/*
 * Copyright (c) 2026 Pingolin LLC
 * This file is part of Pingolin Note.
 *
 * Pingolin Note is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * Pingolin Note is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with Pingolin Note. If not, see <https://www.gnu.org/licenses/>.
 */

/**
 * Real-time collaboration client: Yjs-backed sync over the note server's
 * WebSocket relay.
 *
 * Every on-wire frame is wrapped in a per-note session-key AEAD, so the
 * relay is provably blind to note content: it does blind binary fan-out and
 * never parses the payload. This is fail closed: without a session key the
 * session refuses to connect rather than fall back to plaintext Yjs.
 *
 * Lifecycle:
 *   const session = new CollabSession(noteId, storedText);
 *   session.connect();              // opens WebSocket, asks the room and the server
 *   session.onReady(cb)             // the doc has joined: bind the editor now
 *   session.yText                    // Y.Text to bind CodeMirror to
 *   session.onRemoteChange(cb)      // a peer's change, once joined
 *   session.destroy();              // closes socket, frees doc
 *
 * A text note joins its session before anything is bound to it, so that
 * reopening a shared note after live edits does not put its text in twice.
 * Its document starts empty. It asks the room for everyone's state (sync
 * step 1) and the server for its snapshot. Someone in the room with words:
 * their state is the note's, not the snapshot. No one within JOIN_WAIT_MS:
 * the snapshot, brought to the stored text by the smallest edit (an edit
 * saved without a live session came after it), or, when there is none (a
 * 204, or one this key does not open; never an error), the stored text
 * seeded. Seeding first and merging after would put a second copy of the
 * same words beside the first whenever they had been reached by live edits
 * (other ids for the same text). A doc that has not joined answers no one.
 * Joining without a peer's words, it tells the room all it holds; once
 * joined, it does so after every reconnect.
 *
 * A board (lib/board) brings its own document instead (`{ doc }`): loaded
 * from the board's saved state, not seeded from text, and observed whole by
 * the board's own session (lib/board/session), which sees every remote update
 * this session applies to it. Same room, same relay, and a key of its own: a
 * page from before boards opens a board as its text, in the same room, and
 * the two read nothing of each other.
 */
import * as Y from 'yjs';
import { encoding, decoding } from 'lib0';
import * as syncProtocol from 'y-protocols/sync';
import { Awareness, encodeAwarenessUpdate, applyAwarenessUpdate } from 'y-protocols/awareness';
import { deriveCollabKey, encryptCollabPayload, decryptCollabPayload, getVaultKey } from './crypto';
import { blake3 } from '@noble/hashes/blake3';
import { accountFetch, getTabAccount, isStopped, reportAccountMismatch } from './account';
import { smallestChange } from './textChange';

/** The collab relay's close code for a socket opened for another account. */
export const CLOSE_ACCOUNT_MISMATCH = 4409;

const MESSAGE_SYNC = 0;
const MESSAGE_AWARENESS = 1;
// Debounce window for the server-snapshot upload while editing.
const SNAPSHOT_DEBOUNCE_MS = 5000;
/**
 * A snapshot sent as the page goes out of sight goes as a keepalive request
 * when its body is at most this: browsers allow 64 KiB to all of a page's
 * keepalive requests together.
 */
const KEEPALIVE_MAX_BYTES = 60_000;
/** How long a joining text note listens for the room before it goes on without it. */
export const JOIN_WAIT_MS = 1500;
/** A failed snapshot read is asked again after this, doubling, up to 30 s. */
const SNAPSHOT_RETRY_MS = 2000;
/** The text doc's record of the newest version its words were saved as (`markSaved`). */
const SAVED_MAP = 'saved';

/** Two encoded state vectors naming the same clocks. */
function sameVector(a: Uint8Array, b: Uint8Array): boolean {
  const x = Y.decodeStateVector(a);
  const y = Y.decodeStateVector(b);
  if (x.size !== y.size) return false;
  for (const [client, clock] of x) if (y.get(client) !== clock) return false;
  return true;
}

/** Whether a document holds nothing yet (no item from anyone). */
function emptyDoc(doc: Y.Doc): boolean {
  return Y.decodeStateVector(Y.encodeStateVector(doc)).size === 0;
}

/**
 * Bring `text` to `target` by the smallest edit (`smallestChange`), not
 * everything deleted and put in again, which would cut across what anyone
 * else is typing and leave two copies where they typed. Whether it changed.
 */
export function editTextTo(text: Y.Text, target: string): boolean {
  const change = smallestChange(text.toString(), target);
  if (!change) return false;
  const edit = () => {
    if (change.to > change.from) text.delete(change.from, change.to - change.from);
    if (change.insert) text.insert(change.from, change.insert);
  };
  if (text.doc) text.doc.transact(edit);
  else edit();
  return true;
}

/** The low 53 bits of the little-endian u64 in a hash's first 8 bytes: a client id, exact as a JS number. */
function clientIdOf(h: Uint8Array): number {
  const lo = (h[0] | (h[1] << 8) | (h[2] << 16) | (h[3] << 24)) >>> 0; // low 32 bits, unsigned
  const hi = (h[4] | (h[5] << 8) | (h[6] << 16) | (h[7] << 24)) >>> 0; // next 32 bits, unsigned
  return lo + (hi & 0x1fffff) * 4294967296; // low 53 bits, exact
}

const RECONCILE_TAG = new TextEncoder().encode('pingolin-note-collab-reconcile/1\0');

/**
 * The edit that brings a snapshot's text to `target`, made the same way on
 * every device: on the snapshot's own structure, by the smallest change
 * (`editTextTo`), under a client id derived from the snapshot's bytes and the
 * target (BLAKE3, low 53 bits, as the seed's). Two devices that join on the
 * same snapshot with the same stored text, at the same moment or with one's
 * frames never passed on (a reader's), make the very same items, which merge
 * as one: under their own ids, the words put in would show twice. Null when
 * the snapshot's text is the target already.
 */
export function reconcileUpdate(snapshot: Uint8Array, target: string): Uint8Array | null {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, snapshot);
    const text = doc.getText('body');
    if (text.toString() === target) return null;
    const words = new TextEncoder().encode(target);
    const input = new Uint8Array(RECONCILE_TAG.length + 4 + snapshot.length + words.length);
    input.set(RECONCILE_TAG, 0);
    new DataView(input.buffer).setUint32(RECONCILE_TAG.length, snapshot.length, true);
    input.set(snapshot, RECONCILE_TAG.length + 4);
    input.set(words, RECONCILE_TAG.length + 4 + snapshot.length);
    let h = blake3(input);
    // An id the snapshot holds already is someone else's: the next one.
    const held = Y.decodeStateVector(Y.encodeStateVector(doc));
    while (held.has(clientIdOf(h))) h = blake3(h);
    doc.clientID = clientIdOf(h);
    const before = Y.encodeStateVector(doc);
    editTextTo(text, target);
    return Y.encodeStateAsUpdate(doc, before);
  } finally {
    doc.destroy();
  }
}

/**
 * Build a deterministic Yjs update that seeds `text` as the note "body".
 *
 * The seed's CRDT client id is derived from the content (BLAKE3) rather than a
 * fixed constant. Two clients that seed byte-identical text mint the same items
 * at the same (clientID, clock), so Yjs de-dups them on merge and the note
 * converges to a single copy. Two clients that seed divergent text get different
 * client ids, so their items do not collide at a shared coordinate: they merge
 * as ordinary concurrent inserts and converge to a harmless duplicate, the safe
 * failure, instead of both landing at (clientID=1, clock=0..) with different
 * content, which violates Yjs's (clientID, clock) dedup and permanently splits
 * the doc.
 *
 * The derivation is the low 53 bits of the little-endian u64 taken from the
 * first 8 bytes of BLAKE3(text), 53 bits so it stays a JS safe integer.
 * Byte-identical to the mobile SDK's note-collab-sdk `deterministic_seed_update`
 * (yrs), so web↔mobile seeds of the same body still dedup, locked by
 * collab.seed.test.ts.
 */
export function deterministicSeedUpdate(text: string): Uint8Array {
  if (!text) return new Uint8Array();
  const seedDoc = new Y.Doc();
  // Content-derived seed client id: low 53 bits of the little-endian u64 from
  // the first 8 bytes of BLAKE3(text). MUST match note-collab-sdk's Rust
  // derivation byte-for-byte (n & ((1<<53)-1)). `lo` is the low 32 bits, `hi &
  // 0x1FFFFF` the next 21 bits (32 + 21 = 53); the result is ≤
  // Number.MAX_SAFE_INTEGER, so it is represented exactly.
  seedDoc.clientID = clientIdOf(blake3(new TextEncoder().encode(text)));
  seedDoc.getText('body').insert(0, text);
  const update = Y.encodeStateAsUpdate(seedDoc);
  seedDoc.destroy();
  return update;
}

export interface CollabPresence {
  /** Display name shown near the remote cursor. */
  name: string;
  /** Stable color string (CSS) for the remote caret + selection. */
  color: string;
}

/** First character of a display name, uppercased, what the remote-caret
 *  badge shows. `Array.from` so an emoji or any astral-plane first character
 *  survives as one glyph instead of half a surrogate pair. */
function initialOf(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return '?';
  return Array.from(trimmed)[0].toUpperCase();
}

/**
 * Resolve the colour to publish for a peer's caret, selection and avatar.
 *
 * `||`, NOT `??`. Callers pass `color: ''` to mean "derive one for me" (
 * NoteModal does exactly that) and `??` only falls back on null/undefined, so
 * the empty string would pass straight through. y-codemirror.next would then
 * write `style="background-color: ; border-color: "` on the caret, an invalid
 * declaration the browser drops, leaving the caret, the selection highlight
 * and the collaborator avatar with NO colour at all. The avatar is where it
 * shows most: it is the one element that fills with the colour rather than
 * merely tinting a 2px border.
 */
export function resolvePresenceColor(presence?: CollabPresence & { userId?: string }): string {
  return (
    presence?.color?.trim() ||
    (presence?.userId ? colorForUser(presence.userId) : '') ||
    '#1a73e8'
  );
}

/** Deterministic pastel-ish color per userId, same user on multiple
 *  devices sees the same color, different users see different colors. */
function colorForUser(userId: string): string {
  let hash = 0;
  for (let i = 0; i < userId.length; i++) {
    hash = (hash * 31 + userId.charCodeAt(i)) | 0;
  }
  const hue = Math.abs(hash) % 360;
  return `hsl(${hue}, 70%, 55%)`;
}

export interface CollabOptions {
  /**
   * The document to keep in step, instead of a new one seeded with the note's
   * text: a board's (lib/board/session). It is the caller's: this session
   * neither seeds it nor destroys it, so a session opened again (a new key)
   * goes on with the same board.
   */
  doc?: Y.Doc;
  /**
   * A text note's: the version its stored text was saved as. A snapshot whose
   * words were saved as this version or a newer one is not taken back to the
   * stored text (`join`): the window was opened on an older row.
   */
  storedVersion?: number;
}

export class CollabSession {
  readonly doc: Y.Doc;
  readonly awareness: Awareness;
  /** Whether `doc` was made here (a text note's), and so goes with the session. */
  private readonly ownsDoc: boolean;
  private readonly onDocUpdate: (update: Uint8Array, origin: unknown) => void;
  private ws: WebSocket | null = null;
  private closed = false;
  /** Debounced server-snapshot upload while editing, so a tab-close/crash mid-edit
   *  still leaves a recent snapshot for the next device to adopt. */
  private snapshotTimer: ReturnType<typeof setTimeout> | null = null;
  private connected = false;
  private retryAttempt = 0;
  private remoteChangeListeners: Array<() => void> = [];
  private connectionListeners: Array<(connected: boolean) => void> = [];
  /** Derived session key, when present every on-wire payload is
   *  XChaCha20-Poly1305 encrypted under this key. Server never sees it. */
  private sessionKey: Uint8Array | null = null;
  private awarenessHandler: ((changed: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => void) | null = null;
  /**
   * The join (a text note; a board's doc is the board's, joined from the
   * start). The stored text, the snapshot's answer, whether someone in the
   * room brought words, and whether the room has been listened to for a whole
   * JOIN_WAIT_MS with the socket open.
   */
  private joined: boolean;
  private readonly storedText: string;
  private readonly storedVersion: number | undefined;
  /** The server's snapshot: not asked yet, asked, none (204), one held until the join decides, or a read that failed. */
  private snapshot: 'unasked' | 'asking' | 'none' | 'held' | 'failed' = 'unasked';
  /** The snapshot's state, kept apart: taken in only when no one in the room has words. */
  private heldSnapshot: Uint8Array | null = null;
  private peerWords = false;
  private heardRoom = false;
  private roomTimer: ReturnType<typeof setTimeout> | null = null;
  private snapshotRetry: ReturnType<typeof setTimeout> | null = null;
  private snapshotRetryMs = SNAPSHOT_RETRY_MS;
  private readyListeners: Array<() => void> = [];

  constructor(
    private noteId: string,
    /** The note's text as this window has it: what the doc is brought to or seeded with when no one is live. */
    initialText: string = '',
    presence?: CollabPresence & { userId?: string },
    /**
     * Shared 32-byte secret both participants derive their session key
     * from. Pass the per-note content key here: owner and recipient
     * hold the same bytes, so they end up with matching session keys.
     * Falls back to the vault key (owner-only) when no secret is given,
     * which keeps legacy notes working for their owner.
     */
    secret?: Uint8Array | null,
    options: CollabOptions = {},
  ) {
    this.ownsDoc = !options.doc;
    this.doc = options.doc ?? new Y.Doc();
    this.storedText = initialText;
    this.storedVersion = options.storedVersion;
    this.joined = !this.ownsDoc;
    this.awareness = new Awareness(this.doc);
    const base = secret ?? getVaultKey();
    this.sessionKey = base ? deriveCollabKey(noteId, base, options.doc ? 'board' : 'text') : null;

    // Seed local presence state so remote clients can render our cursor.
    const color = resolvePresenceColor(presence);
    // y-codemirror.next renders `user.name` verbatim into the remote-caret
    // badge and offers no render hook, so publish the initial: the badge is a
    // circular avatar, not a name label. Deriving it here rather than clipping
    // the name in CSS is what lets that badge use ordinary flex centring, the
    // CSS-only approach needs `font-size: 0` plus `::first-letter`, which
    // forbids `display: flex` and silently collapses every `em` on the element.
    // The full name rides along separately; nothing else reads awareness (the
    // co-edit banner comes from the lock API, and no mobile client uses
    // awareness), so this costs no information anyone is using.
    const fullName = presence?.name ?? 'You';
    this.awareness.setLocalStateField('user', {
      name: initialOf(fullName),
      fullName,
      color,
    });
    // A text note's doc stays empty until it has joined (`join`): nothing is
    // seeded here.
    this.onDocUpdate = (update: Uint8Array, origin: unknown) => {
      // Forward every local (non-remote) update to the relay
      if (origin === this) return;
      this.sendSyncMessage(update);
      this.scheduleSnapshotUpload();
    };
    this.doc.on('update', this.onDocUpdate);

    // Forward local awareness updates to the relay. We include our own
    // clientID in the broadcast so other participants can apply the
    // merged state.
    this.awarenessHandler = ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }) => {
      const changed = [...added, ...updated, ...removed];
      if (changed.length === 0) return;
      const update = encodeAwarenessUpdate(this.awareness, changed);
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
      encoding.writeVarUint8Array(encoder, update);
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.sendRaw(this.ws, encoding.toUint8Array(encoder));
      }
    };
    this.awareness.on('update', this.awarenessHandler);
  }

  connect(): void {
    if (this.closed) return;
    // Fail closed: without a session key every frame would ride the relay as
    // plaintext Yjs, defeating its blindness. Refuse to open the socket. The
    // normal editable-note path always derives a key (the per-note content key,
    // or the vault key for the owner), so this only trips when the user could
    // not decrypt the note anyway: nothing to collaborate on.
    if (!this.sessionKey) {
      console.warn('[note/collab] no session key — refusing to open a plaintext collab socket');
      this.connectionListeners.forEach(fn => fn(false));
      return;
    }
    // The socket names its account in its first frame (a WebSocket carries no
    // custom header, and a query string would land in the proxy's logs). With
    // no confirmed account, or a tab already stopped, there is nothing to open.
    const account = getTabAccount();
    if (!account || isStopped()) {
      this.connectionListeners.forEach(fn => fn(false));
      return;
    }
    // The server's snapshot: a board takes it in at every connect; a text note
    // asks for it once, to join on (`join`).
    if (!this.ownsDoc || this.snapshot === 'unasked') void this.fetchServerSnapshot();
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/api/v1/collab/${this.noteId}`;
    const ws = new WebSocket(url);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;

    ws.onopen = () => {
      // First, before any Yjs frame: which account this socket is for. The
      // relay reads it before joining the room and closes with
      // CLOSE_ACCOUNT_MISMATCH when it is not the session's.
      ws.send(JSON.stringify({ account }));
      this.connected = true;
      this.retryAttempt = 0;
      this.connectionListeners.forEach(fn => fn(true));
      // Send our initial state vector so other participants relay any
      // deltas we haven't seen. The backend is a dumb relay, so this
      // goes to every other participant, who each reply with missing
      // updates.
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MESSAGE_SYNC);
      syncProtocol.writeSyncStep1(encoder, this.doc);
      this.sendRaw(ws, encoding.toUint8Array(encoder));
      if (!this.joined) {
        // Joining: the room has JOIN_WAIT_MS to answer, with this socket open.
        if (this.roomTimer) clearTimeout(this.roomTimer);
        this.roomTimer = setTimeout(() => {
          this.roomTimer = null;
          if (this.ws !== ws || ws.readyState !== WebSocket.OPEN) return;
          this.heardRoom = true;
          // Something a peer sent was taken in, if not all of it yet: theirs.
          if (!emptyDoc(this.doc)) this.peerWords = true;
          this.join();
        }, JOIN_WAIT_MS);
      } else if (this.ownsDoc) {
        // Back after a drop: what this doc took in while away, typing above
        // all, goes to the room, which never asks a peer for more.
        this.tellRoom(ws);
      }
    };

    ws.onmessage = (event: MessageEvent) => {
      const frame = new Uint8Array(event.data as ArrayBuffer);
      const data = this.decryptFrame(frame);
      if (!data) {
        // Decryption failure, likely another client without the vault
        // key (shouldn't happen for a user's own notes). Skip the frame;
        // the sync protocol is resilient to dropped messages.
        return;
      }
      const decoder = decoding.createDecoder(data);
      const messageType = decoding.readVarUint(decoder);
      if (messageType === MESSAGE_SYNC) {
        // Joining: a doc that has not joined answers no one, since nothing it
        // holds is the note's yet. It tells the room when it joins (`join`).
        if (!this.joined && decoding.peekVarUint(decoder) === syncProtocol.messageYjsSyncStep1) return;
        // A peer that joined with changes we lack (a board edited offline
        // before it was opened here): read its state vector before the reply.
        const theyHaveMore = !this.ownsDoc && this.peerHasMore(decoding.clone(decoder));
        const before = this.joined ? null : Y.encodeStateVector(this.doc);
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MESSAGE_SYNC);
        const reply = syncProtocol.readSyncMessage(decoder, encoder, this.doc, this);
        if (encoding.length(encoder) > 1 && ws.readyState === WebSocket.OPEN) {
          this.sendRaw(ws, encoding.toUint8Array(encoder));
        }
        // The relay only forwards, so nobody else asks a late joiner for what
        // it brought: ask it, once our reply is out. It answers with exactly
        // what we lack, after which our state holds all of its and this does
        // not fire again (it never fires between two peers that are level).
        if (theyHaveMore && ws.readyState === WebSocket.OPEN) {
          const ask = encoding.createEncoder();
          encoding.writeVarUint(ask, MESSAGE_SYNC);
          syncProtocol.writeSyncStep1(ask, this.doc);
          this.sendRaw(ws, encoding.toUint8Array(ask));
        }
        if (before) {
          // Joining: someone in the room has words, all of which this doc now
          // holds. Theirs is the live text, and it wins.
          if (!sameVector(before, Y.encodeStateVector(this.doc)) && !this.waitsForMore()) {
            this.peerWords = true;
            this.join();
          }
        } else if (reply === syncProtocol.messageYjsSyncStep2) {
          // A remote update applied to our doc: notify listeners.
          this.remoteChangeListeners.forEach(fn => fn());
        }
      } else if (messageType === MESSAGE_AWARENESS) {
        const update = decoding.readVarUint8Array(decoder);
        applyAwarenessUpdate(this.awareness, update, this);
      }
    };

    ws.onclose = (event: CloseEvent) => {
      this.connected = false;
      // A room listened to for less than a whole JOIN_WAIT_MS has not been heard.
      if (this.roomTimer) { clearTimeout(this.roomTimer); this.roomTimer = null; }
      this.connectionListeners.forEach(fn => fn(false));
      this.ws = null;
      // Another account's session: stop the tab (wipe + reload), never retry.
      if (event?.code === CLOSE_ACCOUNT_MISMATCH) {
        this.closed = true;
        reportAccountMismatch();
        return;
      }
      if (this.closed) return;
      // Reconnect with exponential backoff, capped.
      const delay = Math.min(1000 * 2 ** this.retryAttempt, 30_000);
      this.retryAttempt++;
      setTimeout(() => this.connect(), delay);
    };

    ws.onerror = () => {
      // onclose fires right after; nothing extra to do here.
    };
  }

  /**
   * Whether a sync message is a peer's first step (its state vector) naming
   * changes this document does not have yet. Deletions are not counted (a
   * state vector does not show them); they reach this device with the
   * peer's next save.
   */
  private peerHasMore(decoder: decoding.Decoder): boolean {
    try {
      if (decoding.readVarUint(decoder) !== syncProtocol.messageYjsSyncStep1) return false;
      const theirs = Y.decodeStateVector(decoding.readVarUint8Array(decoder));
      const mine = Y.decodeStateVector(Y.encodeStateVector(this.doc));
      for (const [client, clock] of theirs) {
        if (clock > (mine.get(client) ?? 0)) return true;
      }
    } catch {
      /* not a state vector: nothing to ask for */
    }
    return false;
  }

  /** Whether this doc holds changes it cannot place yet (what they were made on has not come). */
  private waitsForMore(): boolean {
    return this.doc.store.pendingStructs !== null || this.doc.store.pendingDs !== null;
  }

  /** Everything this doc holds, to everyone in the room: each takes in what it lacks. */
  private tellRoom(ws: WebSocket): void {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_SYNC);
    syncProtocol.writeUpdate(encoder, Y.encodeStateAsUpdate(this.doc));
    this.sendRaw(ws, encoding.toUint8Array(encoder));
  }

  private sendSyncMessage(update: Uint8Array): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_SYNC);
    syncProtocol.writeUpdate(encoder, update);
    this.sendRaw(this.ws, encoding.toUint8Array(encoder));
  }

  /** Wrap [plain] in the per-note AEAD and ship it. The relay only ever
   *  sees opaque XChaCha20-Poly1305 ciphertext.
   *
   *  Fail closed: never put plaintext Yjs on the wire. `connect()` refuses to
   *  open a socket without a session key, so we should always have one here;
   *  if we somehow don't, drop the frame and tear the socket down rather than
   *  leak note content to the (blind) relay. */
  private sendRaw(ws: WebSocket, plain: Uint8Array): void {
    if (!this.sessionKey) {
      console.error('[note/collab] session key missing at send — closing socket to avoid plaintext');
      try { ws.close(); } catch { /* already closing */ }
      return;
    }
    ws.send(encryptCollabPayload(this.sessionKey, plain));
  }

  /** Reverse of sendRaw: unwrap the AEAD. Returns null on decryption
   *  failure (or, fail-closed, when we have no key) so the caller skips the
   *  frame instead of treating ciphertext/plaintext ambiguously. */
  private decryptFrame(wire: Uint8Array): Uint8Array | null {
    if (!this.sessionKey) return null;
    return decryptCollabPayload(this.sessionKey, wire);
  }

  /**
   * GET the server's stored encrypted snapshot: the op structure everyone's
   * edits were made on, which a text note joins on instead of re-deriving ops
   * from the DB text. A board's is taken in as it comes, with origin=this so
   * it isn't re-broadcast. A text note's is held until it joins (`join`): 200
   * is a snapshot, 204 none, and anything else (an error, no network) says
   * nothing and is asked again, since a seed beside a snapshot that exists
   * would put the text in twice.
   */
  private async fetchServerSnapshot(): Promise<void> {
    if (this.closed || !this.sessionKey) return;
    if (!this.ownsDoc) {
      try {
        const resp = await accountFetch(`/api/v1/collab/${this.noteId}/snapshot`, { credentials: 'same-origin' });
        if (resp.status !== 200) return;
        const update = this.decryptFrame(new Uint8Array(await resp.arrayBuffer()));
        if (update && !this.closed) Y.applyUpdate(this.doc, update, this);
      } catch {
        /* best-effort */
      }
      return;
    }
    this.snapshot = 'asking';
    let answer: 'none' | 'held' | 'failed' = 'failed';
    let held: Uint8Array | null = null;
    try {
      const resp = await accountFetch(`/api/v1/collab/${this.noteId}/snapshot`, { credentials: 'same-origin' });
      if (resp.status === 204) answer = 'none';
      else if (resp.status === 200) {
        // One this key does not open was stored under the note's key before a
        // new one: no state of this session's.
        held = this.decryptFrame(new Uint8Array(await resp.arrayBuffer()));
        answer = held ? 'held' : 'none';
      }
    } catch {
      answer = 'failed';
    }
    if (this.closed || this.joined) return;
    this.snapshot = answer;
    this.heldSnapshot = held;
    if (answer === 'failed') {
      if (this.snapshotRetry) clearTimeout(this.snapshotRetry);
      this.snapshotRetry = setTimeout(() => {
        this.snapshotRetry = null;
        if (!this.closed && !this.joined) void this.fetchServerSnapshot();
      }, this.snapshotRetryMs);
      this.snapshotRetryMs = Math.min(this.snapshotRetryMs * 2, 30_000);
      return;
    }
    this.join();
  }

  /**
   * Join once what is known allows it (see the lifecycle above): on a peer's
   * words at once; otherwise once the room has been heard and the server has
   * answered, on its snapshot brought to the stored text, or with none on the
   * stored text seeded. Then the room is told, so a peer opening at the same
   * moment joins on this. A snapshot read that failed waits for the next.
   */
  private join(): void {
    if (this.joined || this.closed) return;
    if (!this.peerWords && (!this.heardRoom || (this.snapshot !== 'none' && this.snapshot !== 'held'))) return;
    this.joined = true;
    if (this.roomTimer) { clearTimeout(this.roomTimer); this.roomTimer = null; }
    if (this.snapshotRetry) { clearTimeout(this.snapshotRetry); this.snapshotRetry = null; }
    const held = this.heldSnapshot;
    this.heldSnapshot = null;
    if (!this.peerWords) {
      let changed = false;
      if (held) {
        // The state everyone's edits were made on, with the stored text
        // winning, as an edit saved without a live session came after it, by
        // the edit every device makes alike (`reconcileUpdate`), so devices
        // joining on it at once, and one still on the snapshot, hold it once.
        // Not when the snapshot's words were saved as the stored version or
        // a newer one: then this window opened on an older row, and the words
        // live sessions saved since stay.
        Y.applyUpdate(this.doc, held, this);
        const savedAs = this.savedAs();
        if (savedAs === null || this.storedVersion === undefined || this.storedVersion > savedAs) {
          const edit = reconcileUpdate(held, this.storedText);
          if (edit) {
            Y.applyUpdate(this.doc, edit, this);
            changed = true;
          }
        }
      } else if (this.storedText) {
        // No one has this note's state: its text, seeded as every device
        // seeds it (deterministicSeedUpdate), so two first opens are one copy.
        Y.applyUpdate(this.doc, deterministicSeedUpdate(this.storedText), this);
        changed = true;
      }
      if (this.ws && this.ws.readyState === WebSocket.OPEN) this.tellRoom(this.ws);
      if (changed) this.scheduleSnapshotUpload();
    }
    const ready = this.readyListeners;
    this.readyListeners = [];
    ready.forEach(fn => fn());
  }

  /** PUT our full encrypted state as the note's server snapshot so later joiners
   *  adopt it instead of re-seeding. Best-effort, fire-and-forget. `keepalive`:
   *  the page is going out of sight, and a small enough body goes as a request
   *  the browser sends even if the page is frozen or closed right after. */
  private async uploadSnapshot(keepalive = false): Promise<void> {
    // A doc that has not joined is not the note's state: never stored over it.
    if (!this.sessionKey || !this.joined) return;
    try {
      const blob = encryptCollabPayload(this.sessionKey, Y.encodeStateAsUpdate(this.doc));
      const body = new ArrayBuffer(blob.byteLength);
      new Uint8Array(body).set(blob);
      await accountFetch(`/api/v1/collab/${this.noteId}/snapshot`, {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/octet-stream' },
        body,
        ...(keepalive && body.byteLength <= KEEPALIVE_MAX_BYTES ? { keepalive: true } : {}),
      });
    } catch {
      /* best-effort */
    }
  }

  /** Debounce a snapshot upload for SNAPSHOT_DEBOUNCE_MS after the last local
   *  edit, coalescing rapid edits into one PUT. */
  private scheduleSnapshotUpload(): void {
    if (this.closed || !this.joined) return;
    if (this.snapshotTimer) clearTimeout(this.snapshotTimer);
    this.snapshotTimer = setTimeout(() => {
      this.snapshotTimer = null;
      void this.uploadSnapshot();
    }, SNAPSHOT_DEBOUNCE_MS);
  }

  hasSessionKey(): boolean {
    return this.sessionKey !== null;
  }

  /** Number of other participants in the room, excluding ourselves.
   *  Drawn from y-protocols/awareness so it stays in sync with the
   *  remote-cursor rendering. Returns 0 when alone or disconnected. */
  peerCount(): number {
    const states = this.awareness.getStates();
    const myId = this.awareness.clientID;
    let count = 0;
    for (const clientId of states.keys()) {
      if (clientId !== myId) count++;
    }
    return count;
  }

  /** Registers [fn] to fire whenever the peer set changes (someone
   *  joins, leaves, or updates their awareness state). */
  onPeersChange(fn: (count: number) => void): () => void {
    const handler = () => fn(this.peerCount());
    this.awareness.on('change', handler);
    return () => this.awareness.off('change', handler);
  }

  onRemoteChange(fn: () => void): () => void {
    this.remoteChangeListeners.push(fn);
    return () => {
      this.remoteChangeListeners = this.remoteChangeListeners.filter(x => x !== fn);
    };
  }

  /**
   * A save of this text reached the server as `version`. Kept in the doc, and
   * so in every snapshot, for the next device to join on (`join`): the words
   * this doc holds are at least as new as that version.
   */
  markSaved(version: number): void {
    if (!this.ownsDoc || !this.joined || this.closed) return;
    const was = this.savedAs();
    if (was === null || was < version) this.doc.getMap(SAVED_MAP).set('version', version);
    // The saved words reach the server's snapshot now, not SNAPSHOT_DEBOUNCE_MS
    // later: a phone put away within that leaves the snapshot behind the saved
    // text, the next device to open the note alone brings it there under ids
    // of its own, and the phone's copy of the same words, when it comes back,
    // is a second one.
    this.uploadNow();
  }

  /**
   * The page is going out of sight (another app, a locked phone, a closed
   * tab): a snapshot upload still waiting goes now, as a keepalive request
   * when it is small enough to be one.
   */
  flushSnapshot(): void {
    if (!this.snapshotTimer || this.closed) return;
    clearTimeout(this.snapshotTimer);
    this.snapshotTimer = null;
    void this.uploadSnapshot(true);
  }

  private uploadNow(): void {
    if (this.snapshotTimer) { clearTimeout(this.snapshotTimer); this.snapshotTimer = null; }
    void this.uploadSnapshot();
  }

  /** The newest version this doc's words were saved as, when one was recorded. */
  private savedAs(): number | null {
    const version = this.doc.getMap(SAVED_MAP).get('version');
    return typeof version === 'number' ? version : null;
  }

  /** Registers [fn] to run once the doc has joined (at once for a board's). */
  onReady(fn: () => void): () => void {
    if (this.joined) {
      fn();
      return () => {};
    }
    this.readyListeners.push(fn);
    return () => {
      this.readyListeners = this.readyListeners.filter(x => x !== fn);
    };
  }

  /** Whether the doc has joined: bound to nothing before. */
  isJoined(): boolean {
    return this.joined;
  }

  /** Bring the text to `target` by the smallest edit, as this device's own (sent to the room). */
  setText(target: string): void {
    editTextTo(this.yText, target);
  }

  onConnectionChange(fn: (connected: boolean) => void): () => void {
    this.connectionListeners.push(fn);
    return () => {
      this.connectionListeners = this.connectionListeners.filter(x => x !== fn);
    };
  }

  isConnected(): boolean {
    return this.connected;
  }

  /** The text note's Y.Text, to bind CodeMirror to. */
  get yText(): Y.Text {
    return this.doc.getText('body');
  }

  getText(): string {
    return this.yText.toString();
  }

  destroy(): void {
    this.closed = true;
    if (this.snapshotTimer) { clearTimeout(this.snapshotTimer); this.snapshotTimer = null; }
    if (this.roomTimer) { clearTimeout(this.roomTimer); this.roomTimer = null; }
    if (this.snapshotRetry) { clearTimeout(this.snapshotRetry); this.snapshotRetry = null; }
    this.readyListeners = [];
    // Push our final state to the server (encoded synchronously here, before the
    // doc is destroyed) so the next device to open this note adopts it.
    void this.uploadSnapshot();
    if (this.awarenessHandler) this.awareness.off('update', this.awarenessHandler);
    this.awareness.destroy();
    this.ws?.close();
    this.ws = null;
    this.doc.off('update', this.onDocUpdate);
    // A board's document stays with the board (CollabOptions.doc).
    if (this.ownsDoc) this.doc.destroy();
  }
}
