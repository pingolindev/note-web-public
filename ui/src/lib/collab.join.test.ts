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

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as Y from 'yjs';
import { bothVersions, joinedText } from './collabJoin';

/**
 * A shared text note joins its live session before anything is bound to it
 * (lib/collab). Otherwise closing and reopening a shared note after live
 * edits would show its whole text twice ("base X fromOwner fromPeerbase X
 * fromOwner fromPeer"), and the window would save it so: a session that seeds
 * the stored text first and merges the room and the server's snapshot on top
 * holds the same words, reached by live edits, under other ids, so both stay.
 *
 * Over a relay that forwards every frame to the room, as the server does, and
 * a server that keeps one snapshot (200) or none (204).
 */

const ME = 'aaaaaaaa-0000-4000-8000-0000000000aa';
const NOTE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const SECRET = new Uint8Array(32).fill(7);

class FakeSocket {
  static OPEN = 1;
  static CLOSED = 3;
  static made: FakeSocket[] = [];
  /** Frames on their way, while set: delivered by `release`. */
  static held: Array<() => void> | null = null;
  readyState = 0;
  binaryType = 'blob';
  sent: unknown[] = [];
  /** A frozen page (a phone put away): what reaches it waits until it wakes. */
  asleep = false;
  private inbox: Array<() => void> = [];
  /** A reader's socket: the relay passes on none of its frames. */
  dropsFrames = false;
  onopen: (() => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) { FakeSocket.made.push(this); }
  /** The relay: a binary frame reaches every other open socket in the room. */
  send(data: unknown) {
    this.sent.push(data);
    if (typeof data === 'string' || this.dropsFrames) return;
    const bytes = data as Uint8Array;
    for (const to of FakeSocket.made) {
      if (to === this || to.readyState !== FakeSocket.OPEN || to.url !== this.url) continue;
      const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      const deliver = () => {
        if (to.readyState !== FakeSocket.OPEN) return;
        if (to.asleep) to.inbox.push(deliver);
        else to.onmessage?.({ data: buffer } as MessageEvent);
      };
      if (FakeSocket.held) FakeSocket.held.push(deliver);
      else deliver();
    }
  }
  static release() {
    const frames = FakeSocket.held ?? [];
    FakeSocket.held = null;
    frames.forEach(deliver => deliver());
  }
  wake() {
    this.asleep = false;
    const frames = this.inbox;
    this.inbox = [];
    frames.forEach(deliver => deliver());
  }
  close() { this.readyState = FakeSocket.CLOSED; }
  open() { this.readyState = FakeSocket.OPEN; this.onopen?.(); }
  /** The network drops it: the session hears a close and reconnects. */
  drop() { this.readyState = FakeSocket.CLOSED; this.onclose?.({ code: 1006 }); }
}

function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() { return m.size; },
    clear: () => m.clear(),
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    key: (i: number) => [...m.keys()][i] ?? null,
    removeItem: (k: string) => { m.delete(k); },
    setItem: (k: string, v: string) => { m.set(k, String(v)); },
  } as Storage;
}

/** The note server's snapshot store: GET 200 or 204, PUT keeps the body. */
const server = { snapshot: null as Uint8Array | null, puts: 0, failGets: 0, keepalive: [] as boolean[] };

let collab: typeof import('./collab');
let account: typeof import('./account');

beforeEach(async () => {
  FakeSocket.made = [];
  FakeSocket.held = null;
  server.snapshot = null;
  server.puts = 0;
  server.failGets = 0;
  server.keepalive = [];
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal('window', { location: { protocol: 'https:', host: 'note.pingolindev.com' } });
  vi.stubGlobal('sessionStorage', memoryStorage());
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit = {}) => {
    if (!String(input).endsWith(`/api/v1/collab/${NOTE}/snapshot`)) return new Response(null, { status: 404 });
    if (init.method === 'PUT') {
      server.puts++;
      server.keepalive.push(init.keepalive === true);
      server.snapshot = new Uint8Array(init.body as ArrayBuffer);
      return new Response(null, { status: 204 });
    }
    if (server.failGets > 0) {
      server.failGets--;
      throw new TypeError('Failed to fetch');
    }
    return server.snapshot ? new Response(server.snapshot.slice(), { status: 200 }) : new Response(null, { status: 204 });
  }));
  vi.resetModules();
  const crypto = await import('./crypto');
  await crypto.initCrypto();
  account = await import('./account');
  collab = await import('./collab');
  account.setTabAccount(ME);
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** A device opening the note with `text` stored (saved as `version`): its session, connected, its socket open. */
function open(text: string, version?: number) {
  const s = new collab.CollabSession(NOTE, text, undefined, SECRET, version === undefined ? {} : { storedVersion: version });
  s.connect();
  const ws = FakeSocket.made[FakeSocket.made.length - 1];
  ws.open();
  return { s, ws };
}

/** Long enough for any session opened before to have heard the room and the server. */
const settle = () => vi.advanceTimersByTimeAsync((collab.JOIN_WAIT_MS ?? 1500) + 10);

/** At the end of the text, as typing there does. */
const typeAtEnd = (s: { yText: Y.Text }, words: string) => s.yText.insert(s.yText.length, words);

/** The owner and a peer, live in the note, each having typed: the text and both sessions. */
async function liveEdits() {
  const owner = open('base X');
  const peer = open('base X');
  await settle();
  typeAtEnd(owner.s, ' fromOwner');
  typeAtEnd(peer.s, ' fromPeer');
  const text = owner.s.getText();
  expect(text).toBe('base X fromOwner fromPeer');
  expect(peer.s.getText()).toBe(text);
  return { owner, peer, text };
}

describe('a shared text note joins before it is bound', () => {
  it('reopened alone after live edits, holds its text once', async () => {
    const { owner, peer, text } = await liveEdits();
    // Both close; the last one leaves the snapshot. The note was saved as `text`.
    owner.s.destroy();
    peer.s.destroy();
    await vi.advanceTimersByTimeAsync(0);
    expect(server.snapshot).not.toBeNull();
    const again = open(text);
    await settle();
    expect(again.s.getText()).toBe(text);
  });

  it('reopened with the peer still in the note, holds its text once, and both go on as one', async () => {
    const { owner, peer, text } = await liveEdits();
    owner.s.destroy();
    await vi.advanceTimersByTimeAsync(0);
    const again = open(text);
    await settle();
    expect(again.s.getText()).toBe(text);
    expect(peer.s.getText()).toBe(text);
    typeAtEnd(again.s, ' again');
    typeAtEnd(peer.s, ' more');
    expect(again.s.getText()).toBe(`${text} again more`);
    expect(peer.s.getText()).toBe(again.s.getText());
    // The peer reopens too, the owner still in the note.
    peer.s.destroy();
    const peerAgain = open(again.s.getText());
    await settle();
    expect(peerAgain.s.getText()).toBe(`${text} again more`);
  });

  it('a snapshot older than the stored text: the stored text, once, by the smallest edit', async () => {
    const { owner, peer, text } = await liveEdits();
    // The live words were saved as version 5.
    owner.s.markSaved(5);
    const snapshotIds = Y.decodeStateVector(Y.encodeStateVector(owner.s.doc));
    owner.s.destroy();
    peer.s.destroy();
    await vi.advanceTimersByTimeAsync(0);
    // Edited and saved since without a live session (a phone offline), as version 6.
    const stored = `${text} offline`;
    const c = open(stored, 6);
    await settle();
    expect(c.s.getText()).toBe(stored);
    // Only the words it lacked went in, under the id every device derives
    // alike (reconcileUpdate), none under its own: the rest is the snapshot's.
    const ids = Y.decodeStateVector(Y.encodeStateVector(c.s.doc));
    expect(ids.has(c.s.doc.clientID)).toBe(false);
    const added = [...ids].filter(([id]) => !snapshotIds.has(id));
    expect(added).toHaveLength(1);
    expect(added[0][1]).toBe(' offline'.length);
    // The next device joins on it, and so does one opening alone later.
    const d = open(stored);
    await settle();
    expect(d.s.getText()).toBe(stored);
    c.s.destroy();
    d.s.destroy();
    await vi.advanceTimersByTimeAsync(0);
    const e = open(stored);
    await settle();
    expect(e.s.getText()).toBe(stored);
  });

  it('two opening at the same moment on a snapshot older than the stored text hold it once', async () => {
    const { owner, peer, text } = await liveEdits();
    owner.s.markSaved(5);
    owner.s.destroy();
    peer.s.destroy();
    await vi.advanceTimersByTimeAsync(0);
    const stored = `${text} offline`;
    // Neither hears the other while both join: their frames are on the way.
    FakeSocket.held = [];
    const a = open(stored, 6);
    const b = open(stored, 6);
    await settle();
    expect(a.s.isJoined() && b.s.isJoined()).toBe(true);
    expect(a.s.getText()).toBe(stored);
    FakeSocket.release();
    expect(a.s.getText()).toBe(stored);
    expect(b.s.getText()).toBe(stored);
  });

  it('a reader, whose frames the room never gets, joining beside an editor holds the text once', async () => {
    const { owner, peer, text } = await liveEdits();
    owner.s.markSaved(5);
    owner.s.destroy();
    peer.s.destroy();
    await vi.advanceTimersByTimeAsync(0);
    const stored = `${text} offline`;
    const reader = open(stored, 6);
    reader.ws.dropsFrames = true;
    const editor = open(stored, 6);
    await settle();
    expect(reader.s.getText()).toBe(stored);
    expect(editor.s.getText()).toBe(stored);
  });

  it('a peer that saved and was put away within the snapshot\'s wait: the next to open alone, and the peer back, hold its words once', async () => {
    const p = open('base', 1);
    await settle();
    // Its snapshot from the seed went up long ago.
    await vi.advanceTimersByTimeAsync(6000);
    typeAtEnd(p.s, ' new');
    // The live save landed as version 2; within a second the phone is put away.
    p.s.markSaved(2);
    p.ws.asleep = true;
    await vi.advanceTimersByTimeAsync(100);
    const o = open('base new', 2);
    await settle();
    expect(o.s.getText()).toBe('base new');
    await vi.advanceTimersByTimeAsync(10_000);
    p.ws.wake();
    expect(p.s.getText()).toBe('base new');
    expect(o.s.getText()).toBe('base new');
  });

  it('a page hidden before its save landed sends its waiting snapshot at once, as a keepalive', async () => {
    const p = open('base', 1);
    await settle();
    p.s.markSaved(1);
    await vi.advanceTimersByTimeAsync(0);
    typeAtEnd(p.s, ' new');
    p.s.flushSnapshot();
    p.ws.asleep = true;
    await vi.advanceTimersByTimeAsync(0);
    expect(server.keepalive.at(-1)).toBe(true);
    // Its save never left: the stored text is still version 1's.
    const o = open('base', 1);
    await settle();
    expect(o.s.getText()).toBe('base new');
    await vi.advanceTimersByTimeAsync(10_000);
    p.ws.wake();
    expect(p.s.getText()).toBe('base new');
    expect(o.s.getText()).toBe('base new');
  });

  it('a window opened on an older row keeps the words live sessions saved since', async () => {
    const { owner, peer, text } = await liveEdits();
    peer.s.markSaved(5);
    expect(owner.s.doc.getMap('saved').get('version')).toBe(5);
    owner.s.destroy();
    peer.s.destroy();
    await vi.advanceTimersByTimeAsync(0);
    // Its list had not taken in version 5 yet: it opens on version 4's words.
    const stale = open('base X', 4);
    await settle();
    expect(stale.s.getText()).toBe(text);
    // The version the snapshot's words were saved as, held as well.
    const same = open(text, 5);
    await settle();
    expect(same.s.getText()).toBe(text);
  });

  it('a snapshot that records no version (left by an older page): the stored text wins', async () => {
    const { owner, peer } = await liveEdits();
    owner.s.destroy();
    peer.s.destroy();
    await vi.advanceTimersByTimeAsync(0);
    const c = open('base X', 9);
    await settle();
    expect(c.s.getText()).toBe('base X');
  });

  it('records only a newer version, and only once joined', async () => {
    const s = new collab.CollabSession(NOTE, 'words', undefined, SECRET);
    s.markSaved(3);
    expect(s.doc.getMap('saved').get('version')).toBeUndefined();
    s.connect();
    FakeSocket.made[0].open();
    await settle();
    s.markSaved(3);
    s.markSaved(2);
    expect(s.doc.getMap('saved').get('version')).toBe(3);
  });

  it('both opening for the first time, at once or one after the other: the text once', async () => {
    const a = open('first words');
    const b = open('first words');
    await settle();
    expect(a.s.getText()).toBe('first words');
    expect(b.s.getText()).toBe('first words');
    a.s.destroy();
    b.s.destroy();
    server.snapshot = null;
    const c = open('other words');
    await vi.advanceTimersByTimeAsync(700);
    const d = open('other words');
    await settle();
    expect(c.s.getText()).toBe('other words');
    expect(d.s.getText()).toBe('other words');
    typeAtEnd(d.s, '!');
    expect(c.s.getText()).toBe('other words!');
  });

  it('two first opens that never heard each other seed the same words, and meet as one copy', async () => {
    const a = open('same text');
    await settle();
    a.ws.drop();
    const b = open('same text');
    await settle();
    expect(b.s.getText()).toBe('same text');
    // a comes back: it tells the room all it has, and asks for the rest.
    await vi.advanceTimersByTimeAsync(1000);
    FakeSocket.made[FakeSocket.made.length - 1].open();
    expect(a.s.getText()).toBe('same text');
    expect(b.s.getText()).toBe('same text');
  });

  it('closed before it joined: nothing seeded, nothing sent, the snapshot left alone', async () => {
    const { owner, peer, text } = await liveEdits();
    owner.s.destroy();
    peer.s.destroy();
    await vi.advanceTimersByTimeAsync(0);
    const kept = server.snapshot;
    const puts = server.puts;
    const early = open(text);
    await vi.advanceTimersByTimeAsync(200);
    early.s.destroy();
    await settle();
    expect(server.puts).toBe(puts);
    expect(server.snapshot).toBe(kept);
    // Its socket carried the hello and its ask (sync step 1), nothing else.
    expect(early.ws.sent).toHaveLength(2);
    const again = open(text);
    await settle();
    expect(again.s.getText()).toBe(text);
  });

  it('a snapshot read that fails seeds nothing; the next answer decides', async () => {
    const { owner, peer, text } = await liveEdits();
    owner.s.destroy();
    peer.s.destroy();
    await vi.advanceTimersByTimeAsync(0);
    server.failGets = 1;
    const ready = vi.fn();
    const again = open(text);
    again.s.onReady(ready);
    await settle();
    expect(ready).not.toHaveBeenCalled();
    expect(again.s.getText()).toBe('');
    await vi.advanceTimersByTimeAsync(2100);
    expect(ready).toHaveBeenCalledTimes(1);
    expect(again.s.getText()).toBe(text);
  });

  it('waits for the room with its socket open: down, it stays unbound until it connects', async () => {
    const s = new collab.CollabSession(NOTE, 'offline text', undefined, SECRET);
    const ready = vi.fn();
    s.onReady(ready);
    s.connect();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(ready).not.toHaveBeenCalled();
    expect(s.isJoined()).toBe(false);
    FakeSocket.made[0].open();
    await settle();
    expect(ready).toHaveBeenCalledTimes(1);
    expect(s.getText()).toBe('offline text');
  });

  it('a reconnect keeps the doc, and what was typed while away reaches the room once', async () => {
    const { owner, peer, text } = await liveEdits();
    const doc = owner.s.doc;
    owner.ws.drop();
    typeAtEnd(owner.s, ' away');
    expect(peer.s.getText()).toBe(text);
    await vi.advanceTimersByTimeAsync(1000);
    FakeSocket.made[FakeSocket.made.length - 1].open();
    expect(owner.s.doc).toBe(doc);
    expect(peer.s.getText()).toBe(`${text} away`);
    expect(owner.s.getText()).toBe(`${text} away`);
  });

  it('a doc still joining answers no one', async () => {
    const { owner, peer, text } = await liveEdits();
    owner.s.destroy();
    peer.s.destroy();
    await vi.advanceTimersByTimeAsync(0);
    const first = open(text);
    // Holding the snapshot, not joined yet: a device opening now hears nothing from it.
    await vi.advanceTimersByTimeAsync(100);
    const second = open(text);
    expect(second.s.getText()).toBe('');
    expect(first.ws.sent).toHaveLength(2);
    await settle();
    expect(first.s.getText()).toBe(text);
    expect(second.s.getText()).toBe(text);
  });
});

describe('words typed while the session joined', () => {
  /** A window: its session, and the words it shows, put together at the join as the note window does. */
  function openWindow(opened: string) {
    const w = { s: null as unknown as import('./collab').CollabSession, shows: opened, keptApart: null as string | null };
    w.s = new collab.CollabSession(NOTE, opened, undefined, SECRET);
    w.s.onReady(() => {
      const step = joinedText(opened, w.shows, w.s.getText());
      if (step.edit) w.s.setText(step.text);
      w.shows = step.text;
      w.keptApart = step.keepApart;
    });
    w.s.connect();
    FakeSocket.made[FakeSocket.made.length - 1].open();
    return w;
  }

  it('alone: they go in on top of the note', async () => {
    const w = openWindow('line one\nline two');
    w.shows = 'line one\nline two\ntyped early';
    await settle();
    expect(w.s.getText()).toBe('line one\nline two\ntyped early');
    expect(w.keptApart).toBeNull();
  });

  it('with a peer live, they go in beside the peer\'s change, once for both', async () => {
    const peer = open('line one\nline two');
    await settle();
    peer.s.yText.insert(0, 'peer: ');
    // Opened on the text as saved; typed at the end before the room answered.
    const w = new collab.CollabSession(NOTE, 'line one\nline two', undefined, SECRET);
    let shows = 'line one\nline two\ntyped early';
    w.onReady(() => {
      const step = joinedText('line one\nline two', shows, w.getText());
      if (step.edit) w.setText(step.text);
      shows = step.text;
    });
    w.connect();
    FakeSocket.made[FakeSocket.made.length - 1].open();
    expect(shows).toBe('peer: line one\nline two\ntyped early');
    expect(w.getText()).toBe(shows);
    expect(peer.s.getText()).toBe(shows);
  });

  it('on a clash with the peer\'s change neither is lost: theirs stays, the typed version is kept apart', async () => {
    const peer = open('line one\nline two');
    await settle();
    peer.s.setText('line one\nline two by the peer');
    const w = new collab.CollabSession(NOTE, 'line one\nline two', undefined, SECRET);
    let step: ReturnType<typeof joinedText> | null = null;
    w.onReady(() => {
      step = joinedText('line one\nline two', 'line one\nline two typed here', w.getText());
      if (step.edit) w.setText(step.text);
    });
    w.connect();
    FakeSocket.made[FakeSocket.made.length - 1].open();
    expect(step).toEqual({ text: 'line one\nline two by the peer', edit: false, keepApart: 'line one\nline two typed here' });
    expect(peer.s.getText()).toBe('line one\nline two by the peer');
  });
});

describe('reconcileUpdate', () => {
  it('is the same edit on every device, another for another text, and nothing for the same text', () => {
    const doc = new Y.Doc();
    doc.getText('body').insert(0, 'one two');
    const snapshot = Y.encodeStateAsUpdate(doc);
    const a = collab.reconcileUpdate(snapshot, 'one 2 two');
    const b = collab.reconcileUpdate(snapshot, 'one 2 two');
    expect(a).not.toBeNull();
    expect(b).toEqual(a);
    expect(collab.reconcileUpdate(snapshot, 'one 3 two')).not.toEqual(a);
    expect(collab.reconcileUpdate(snapshot, 'one two')).toBeNull();
    // On the snapshot, it makes the target; made twice, it is still once.
    const there = new Y.Doc();
    Y.applyUpdate(there, snapshot);
    Y.applyUpdate(there, a!);
    Y.applyUpdate(there, b!);
    expect(there.getText('body').toString()).toBe('one 2 two');
  });
});

describe('joinedText', () => {
  it('nothing typed: the shared text as it is', () => {
    expect(joinedText('a', 'a', 'a\nb')).toEqual({ text: 'a\nb', edit: false, keepApart: null });
  });
  it('typed what is shared already: nothing to do', () => {
    expect(joinedText('a', 'a\nb', 'a\nb')).toEqual({ text: 'a\nb', edit: false, keepApart: null });
  });
  it('typed on lines no one else changed: both', () => {
    expect(joinedText('a\nb\nc', 'a\nb\nc\nd', 'A\nb\nc')).toEqual({ text: 'A\nb\nc\nd', edit: true, keepApart: null });
  });
  it('the shared text is the opened one: the typed text', () => {
    expect(joinedText('a', 'a b', 'a')).toEqual({ text: 'a b', edit: true, keepApart: null });
  });
  it('a clash: the shared text, the typed one kept apart', () => {
    expect(joinedText('a', 'a mine', 'a theirs')).toEqual({ text: 'a theirs', edit: false, keepApart: 'a mine' });
  });
  it('both versions in the note, the shared one first, when the typed one could not be kept apart', () => {
    expect(bothVersions('a theirs\n\n', 'a mine')).toBe('a theirs\n\na mine');
    expect(bothVersions('a theirs', 'a mine')).toBe('a theirs\n\na mine');
  });
});
