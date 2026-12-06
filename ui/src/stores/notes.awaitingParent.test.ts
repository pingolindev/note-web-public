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

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { NoteItem } from './notes';

/**
 * The note cache and its offline queue belong to one account.
 *
 * With one IndexedDB per browser, a tab left open under account A after B
 * signed in elsewhere could write A's plaintext into it, and B's tab would then
 * render it and replay A's queued edits AS B. So each account has its own
 * database, each queued edit records its account and runs only for it, and the
 * single database older builds kept is adopted whole only by the account the
 * browser recorded as its owner. Anybody else's is deleted unread: its queued
 * edits are plaintext, so nothing proves whose they are, and they are never
 * run as anyone.
 *
 * IndexedDB is an in-memory stand-in for the `idb` calls noteDb makes.
 */

const { ME, OTHER, fake } = vi.hoisted(() => {
  type Store = { keyPath?: string; data: Map<unknown, unknown> };
  type Db = { version: number; stores: Map<string, Store> };
  const dbs = new Map<string, Db>();
  const opened: string[] = [];
  let failNextWrite = false;

  function handle(db: Db) {
    const store = (name: string) => {
      const s = db.stores.get(name);
      if (!s) throw new Error(`no store ${name}`);
      return s;
    };
    const keys = (name: string) => [...store(name).data.keys()].sort();
    const api = (name: string) => ({
      put: async (value: Record<string, unknown>, key?: unknown) => {
        if (failNextWrite) { failNextWrite = false; throw new Error('quota'); }
        const s = store(name);
        s.data.set(s.keyPath ? value[s.keyPath] : key, structuredClone(value));
      },
      getKey: async (key: unknown) => (store(name).data.has(key) ? key : undefined),
      getAllKeys: async () => keys(name),
      getAll: async () => keys(name).map(k => structuredClone(store(name).data.get(k))),
    });
    return {
      objectStoreNames: { contains: (name: string) => db.stores.has(name) },
      createObjectStore: (name: string, opts?: { keyPath?: string }) => {
        db.stores.set(name, { keyPath: opts?.keyPath, data: new Map() });
      },
      getAll: (name: string) => api(name).getAll(),
      get: async (name: string, key: unknown) => structuredClone(store(name).data.get(key)),
      put: (name: string, value: Record<string, unknown>, key?: unknown) => api(name).put(value, key),
      delete: async (name: string, key: unknown) => { store(name).data.delete(key); },
      clear: async (name: string) => { store(name).data.clear(); },
      count: async (name: string) => store(name).data.size,
      transaction: (name: string) => ({ store: api(name), done: Promise.resolve() }),
      close: () => {},
    };
  }

  async function openDB(
    name: string,
    version: number | undefined,
    cbs: { upgrade?: (...a: unknown[]) => void } = {},
  ) {
    let db = dbs.get(name);
    if (version === undefined) {
      if (!db) {
        // idb's openDB with no version on a missing database: upgrade from 0.
        let aborted = false;
        const draft: Db = { version: 1, stores: new Map() };
        cbs.upgrade?.(handle(draft), 0, 1, { abort: () => { aborted = true; } });
        if (aborted) throw new DOMException('aborted', 'AbortError');
        dbs.set(name, draft);
        db = draft;
      }
    } else if (!db || db.version < version) {
      const next: Db = db ?? { version, stores: new Map() };
      cbs.upgrade?.(handle(next), db?.version ?? 0, version, { abort() {} });
      next.version = version;
      dbs.set(name, next);
      db = next;
    }
    opened.push(name);
    return handle(db);
  }

  return {
    ME: '0e0e0e0e-0000-4000-8000-00000000000e',
    OTHER: '0f0f0f0f-0000-4000-8000-00000000000f',
    fake: {
      dbs,
      opened,
      openDB,
      deleteDB: async (name: string) => { dbs.delete(name); },
      failNextWrite: () => { failNextWrite = true; },
      /** A database as a build left it: store → records (keyed by `id`, or by the given key). */
      seed(name: string, contents: Record<string, ReadonlyArray<[unknown, unknown] | object>>) {
        const stores = new Map<string, Store>();
        for (const s of ['notes', 'meta', 'pending', 'rekeys', 'drafts']) {
          stores.set(s, { keyPath: s === 'meta' ? undefined : 'id', data: new Map() });
        }
        for (const [s, rows] of Object.entries(contents)) {
          for (const row of rows) {
            if (Array.isArray(row)) stores.get(s)!.data.set(row[0], row[1]);
            else stores.get(s)!.data.set((row as { id: string }).id, row);
          }
        }
        dbs.set(name, { version: 3, stores });
      },
      records(name: string, store: string): unknown[] {
        const s = dbs.get(name)?.stores.get(store);
        return s ? [...s.data.values()] : [];
      },
    },
  };
});

vi.mock('idb', () => ({ openDB: fake.openDB, deleteDB: fake.deleteDB }));

const apiRequest = vi.fn();
let notebookItemState: 'item' | 'none' = 'none';
vi.mock('../lib/apiClient', () => ({ apiRequest: (...a: unknown[]) => apiRequest(...a) }));
vi.mock('../lib/crypto', () => ({
  isCryptoReady: () => true,
  generateContentKey: () => new Uint8Array(32).fill(1),
  wrapContentKeyWithVault: () => ({ wrappedKey: 'wrap', nonce: 'nonce' }),
  unwrapContentKeyWithVault: () => new Uint8Array(32).fill(1),
  encryptWithContentKey: (plaintext: string) => ({ ciphertext: plaintext, nonce: 'n' }),
  decryptWithContentKey: (d: { ciphertext: string }) => d.ciphertext,
  encryptNote: (plaintext: string) => ({ ciphertext: plaintext, nonce: 'n' }),
  decryptNote: () => { throw new Error('not used here'); },
}));
vi.mock('../lib/previousIdentities', () => ({ ensurePreviousIdentities: async () => 0 }));
vi.mock('../lib/shareUtils', () => ({
  shareNoteWithRecipient: vi.fn(async () => true),
  unshareNoteWithRecipient: vi.fn(async () => true),
  rotateContentKey: vi.fn(async () => ({ rotated: true })),
}));
vi.mock('./notebooks', () => ({
  notebooksStore: {
    notebooks: () => [],
    hasNotebookItem: () => false, learnNotebookItem: async () => false, notebookItemState: async () => notebookItemState,
    getNotebookShares: () => [],
    membersOf: () => [],
    loadFromSyncedItems: () => {},
    gcEditorModes: () => {},
    markNotebookItemsComplete: () => {}, markFullyPulled: () => {}, markPulled: () => {}, whenHoldsReady: async () => {},
    pruneAcceptances: async () => {}, rememberAcceptances: () => {},
  },
}));
const incomingShare = vi.fn();
const applyLocalEdit = vi.fn();
vi.mock('./sharesInbox', () => ({
  sharesInboxStore: {
    getByItemId: (id: string) => incomingShare(id),
    load: async () => true,
    sharedNotebooks: () => [], listedNotebookIds: () => new Set<string>(), cannotAsk: () => {},
    applyLocalEdit: (...a: unknown[]) => applyLocalEdit(...a),
  },
}));
/** The browser's recorded owner, as the auth store reads it back. */
let cachedOwner: string | null = ME;
const recheckAccount = vi.fn(async () => {});
vi.mock('./auth', () => ({
  authStore: { user: () => ({ id: ME, email: 'me@example.test' }), recheckAccount: () => recheckAccount() },
  getCachedOwner: () => cachedOwner,
}));

const LEGACY = 'pingolin-note-cache';
const dbOf = (account: string) => `${LEGACY}.${account}`;
const NOTE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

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

function note(id: string, title: string, version = 1): NoteItem {
  return {
    id, title, body: `${title} body`, noteType: 'text', color: null, isPinned: false,
    isArchived: false, labels: [], sortOrder: 0, editMode: 'rich', notebookId: null,
    hasAttachments: false, version, createdAt: '2026-09-01T00:00:00Z', updatedAt: '2026-09-02T00:00:00Z',
    deleted: false, wrappedContentKey: 'wrap', wrappedContentKeyNonce: 'nonce', foreignOwner: false,
  } as unknown as NoteItem;
}

const pendingCreate = (id: string, title: string) =>
  ({ id, note: note(id, title), op: 'create', queuedAt: '2026-09-20T00:00:00Z' });

let account: typeof import('../lib/account');
let noteDb: typeof import('../lib/noteDb');
let notes: typeof import('./notes');
let local: Storage;

beforeEach(async () => {
  fake.dbs.clear();
  fake.opened.length = 0;
  apiRequest.mockReset();
  incomingShare.mockReset();
  applyLocalEdit.mockReset();
  cachedOwner = ME;
  notebookItemState = 'none';
  recheckAccount.mockClear();
  local = memoryStorage();
  vi.stubGlobal('localStorage', local);
  vi.resetModules();
  account = await import('../lib/account');
  noteDb = await import('../lib/noteDb');
  notes = await import('./notes');
});

afterEach(() => vi.unstubAllGlobals());

/**
 * A write note-backend refuses because the account waits for a parent (403
 * `parent_approval_needed`, lib/family `awaitingParentRefusal`): the refusal
 * lasts only until a parent approves, so what was written is kept queued, as
 * for a write that got no answer, never dropped; the page asks auth again who
 * it is, so the waiting screen takes the notes' place; and "Save my notes"
 * gets the unsent copies (notesStore.unsentOwnNotes).
 *
 * The harness is notes.accountCache.test.ts's: the real noteDb on a fake
 * IndexedDB.
 */

const REFUSED = { success: false, status: 403, error: 'A parent needs to approve this account first.', error_code: 'parent_approval_needed' };
const NOTEBOOK = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const queued = () => (fake.records(dbOf(ME), 'pending') as { note: { title: string } }[]).map(e => e.note.title);

describe('a write refused until a parent approves', () => {
  it('a new note stays queued and shown as waiting, and the page asks who it is again', async () => {
    account.setTabAccount(ME);
    apiRequest.mockResolvedValue(REFUSED);
    expect(await notes.notesStore.createNote({ title: 'kept' } as never)).toEqual({ note: null, queued: true });
    expect(queued()).toEqual(['kept']);
    expect(notes.notesStore.notes().map(n => [n.title, n.pendingSync])).toEqual([['kept', true]]);
    expect(recheckAccount).toHaveBeenCalledTimes(1);
  });

  it('a new note in a notebook is not sent again without it: the refusal is not about the notebook', async () => {
    account.setTabAccount(ME);
    notebookItemState = 'item';
    apiRequest.mockResolvedValue(REFUSED);
    expect(await notes.notesStore.createNote({ title: 'kept', notebookId: NOTEBOOK } as never)).toEqual({ note: null, queued: true });
    expect(apiRequest).toHaveBeenCalledTimes(1);
    expect(queued()).toEqual(['kept']);
  });

  it('an edit stays queued and on the card; asked again at most once a minute', async () => {
    account.setTabAccount(ME);
    await noteDb.putNote(note(NOTE, 'before', 3));
    await notes.notesStore.hydrateFromCache();
    apiRequest.mockResolvedValue(REFUSED);
    expect(await notes.notesStore.updateNote(NOTE, { title: 'after' })).toBe(false);
    expect(await notes.notesStore.updateNote(NOTE, { title: 'after again' })).toBe(false);
    expect(queued()).toEqual(['after again']);
    expect(notes.notesStore.notes().map(n => n.title)).toEqual(['after again']);
    expect(recheckAccount).toHaveBeenCalledTimes(1);
  });

  it('a queued edit sent again and refused stays queued, where any other refusal drops it', async () => {
    account.setTabAccount(ME);
    await noteDb.putNote(note(NOTE, 'before', 3));
    await notes.notesStore.hydrateFromCache();
    await noteDb.queuePending({ id: NOTE, note: note(NOTE, 'written offline', 3), op: 'update', queuedAt: '2026-11-27T00:00:00Z' } as never);
    apiRequest.mockResolvedValue(REFUSED);
    await notes.notesStore.flushPending();
    expect(queued()).toEqual(['written offline']);

    apiRequest.mockResolvedValue({ success: false, status: 403, error: 'Not yours', error_code: 'item_not_owned' });
    await notes.notesStore.flushPending();
    expect(queued()).toEqual([]);
  });

  it('an edit of a note shared with the child stays queued and on the card', async () => {
    account.setTabAccount(ME);
    const shared = { ...note(NOTE, 'shared', 2), foreignOwner: true, openedVia: 'share' };
    incomingShare.mockReturnValue({ note: shared, contentKey: new Uint8Array(32).fill(1) });
    apiRequest.mockResolvedValue(REFUSED);
    expect(await notes.notesStore.updateNote(NOTE, { title: 'after' })).toBe(false);
    expect(applyLocalEdit).toHaveBeenCalledTimes(1);
    expect(queued()).toEqual(['after']);
  });
});

describe('what "Save my notes" gets of the unsent', () => {
  it("the latest copy of each of the account's own notes in the queue", async () => {
    account.setTabAccount(ME);
    await noteDb.queuePending({ ...pendingCreate(NOTE, 'new'), edits: { title: 'new, edited' } } as never);
    await noteDb.queuePending({ id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', note: note('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'edited'), op: 'update', queuedAt: 'x' } as never);
    await noteDb.queuePending({ id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', note: note('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'moved'), op: 'update', queuedAt: 'x', sharingOnly: true } as never);
    await noteDb.queuePending({ id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', note: { ...note('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'theirs'), foreignOwner: true }, op: 'update', queuedAt: 'x' } as never);
    const unsent = await notes.notesStore.unsentOwnNotes();
    expect(unsent.map(n => n.title).sort()).toEqual(['edited', 'new, edited']);
    expect(apiRequest).not.toHaveBeenCalled();
  });
});
