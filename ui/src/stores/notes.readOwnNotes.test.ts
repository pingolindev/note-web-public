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

/**
 * notesStore.readOwnNotes: what "Save my notes" on the waiting screen saves
 * (lib/saveMyNotes.ts). A child whose approval was withdrawn may only read, so
 * this reads every page and writes nothing: no request but the pull, nothing
 * in the offline cache or the send queue, nothing in the store's notes.
 *
 * The mocks are notes.rescue.test.ts's.
 */
const { ME } = vi.hoisted(() => ({ ME: '0e0e0e0e-0000-4000-8000-00000000000e' }));

/**
 * Notes rescued from a copy this browser kept, after a password reset
 * (lib/noteRescue).
 *
 * Why
 *   In the browser the account used before its reset, a note made there is
 *   still shown from that browser's copy, readable, but its key opens with
 *   nothing any more, so saving it fails, and it is not counted with the
 *   locked notes. It is re-saved from the copy, under this identity's key,
 *   when the copy is the server's latest version.
 *
 * Keys here are words: a wrap in `openable` opens, any other does not.
 */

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

const apiRequest = vi.fn();
const openListOf = vi.fn();
vi.mock('../lib/apiClient', () => ({ apiRequest: (...a: unknown[]) => apiRequest(...a) }));
const openable = new Set<string>();
let cryptoReady = true;
vi.mock('../lib/crypto', () => ({
  isCryptoReady: () => cryptoReady,
  generateContentKey: () => new Uint8Array(32).fill(1),
  wrapContentKeyWithVault: () => ({ wrappedKey: 'w', nonce: 'wn' }),
  unwrapContentKeyWithVault: (wrap: string) => (openable.has(wrap) ? new Uint8Array(32).fill(1) : null),
  vaultKeyThatOpens: (wrap: string) => (openable.has(wrap) ? 'current' : null),
  encryptWithContentKey: (plaintext: string) => ({ ciphertext: plaintext, nonce: 'n' }),
  decryptWithContentKey: (d: { ciphertext: string }) => d.ciphertext,
  opensBoundToItem: () => true,
  encryptNote: (plaintext: string) => ({ ciphertext: plaintext, nonce: 'n' }),
  decryptNote: () => { throw new Error('vault-direct decrypt fails in this file'); },
  getPinnedUserKeys: () => null,
}));
let answered = true;
vi.mock('../lib/previousIdentities', () => ({
  ensurePreviousIdentities: async () => 0,
  previousIdentitiesAnswered: () => answered,
}));
vi.mock('../lib/shareUtils', () => ({
  shareNoteWithRecipientResult: vi.fn(async () => ({ ok: true })),
  unshareNoteWithRecipient: vi.fn(async () => true),
  rotateContentKey: vi.fn(async () => ({ rotated: true })),
}));
vi.mock('./notebooks', () => ({
  notebooksStore: {
    openListOf: (rows: unknown[]) => openListOf(rows),
    hasNotebookItem: () => false, learnNotebookItem: async () => false, notebookItemState: async () => 'none', getNotebookShares: () => [], notebooks: () => [], membersOf: () => [],
    loadFromSyncedItems: () => {}, gcEditorModes: () => {}, markNotebookItemsComplete: () => {}, markFullyPulled: () => {}, markPulled: () => {}, whenHoldsReady: async () => {},
    pruneAcceptances: async () => {}, rememberAcceptances: () => {}, notebookOpenedVia: () => 'vault',
  },
}));
const incoming = new Set<string>();
vi.mock('./sharesInbox', () => ({
  sharesInboxStore: {
    getByItemId: (id: string) => (incoming.has(id) ? { note: {} } : undefined),
    load: async () => true, sharedNotebooks: () => [], listedNotebookIds: () => new Set<string>(), cannotAsk: () => {}, applyLocalEdit: () => {},
  },
}));
/** Who the page is signed in as. */
let who: string | null = ME;
vi.mock('./auth', () => ({
  authStore: { user: () => (who ? { id: who, email: 'me@example.test' } : null) },
  getCachedOwner: () => ME,
}));
const copy = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
const { cache, queue } = vi.hoisted(() => ({
  cache: new Map<string, Record<string, unknown>>(),
  queue: new Map<string, Record<string, unknown>>(),
}));
vi.mock('../lib/noteDb', () => ({
  loadNotes: async () => [...cache.values()].map(copy),
  loadCursor: async () => null,
  loadCursorId: async () => null,
  getNote: vi.fn(async (id: string) => (cache.has(id) ? copy(cache.get(id)) : null)),
  putNote: vi.fn(async (n: { id: string }) => { cache.set(n.id, copy(n)); }),
  putNotes: vi.fn(async (ns: { id: string }[]) => { for (const n of ns) cache.set(n.id, copy(n)); }),
  removeNote: vi.fn(async (id: string) => { cache.delete(id); }),
  queuePending: vi.fn(async (e: { id: string }) => { queue.set(e.id, copy(e)); }),
  removePending: vi.fn(async (id: string) => { queue.delete(id); }),
  getPending: vi.fn(async (id: string) => (queue.has(id) ? copy(queue.get(id)) : null)),
  listPending: vi.fn(async () => [...queue.values()].map(copy)),
  countPending: vi.fn(async () => queue.size),
  saveCursor: async () => {},
  saveCursorId: async () => {},
}));

const OTHER = '1f1f1f1f-0000-4000-8000-00000000001f';
const row = (id: string, over: Record<string, unknown> = {}) => ({
  id, user_id: ME, item_type: 1,
  encrypted_content: JSON.stringify({ title: `title ${id}`, body: `body ${id}`, has_attachments: id === 'with-files' }),
  content_nonce: 'n', version: 2,
  created_at: '2026-10-01T00:00:00Z', updated_at: '2026-10-01T00:00:00Z',
  deleted: false, circle_id: null, content_size: 1,
  wrapped_content_key: 'opens', wrapped_content_key_nonce: 'w-n', ...over,
});
const page = (items: unknown[], cursor: string | null, has_more: boolean, cursor_id: string | null = cursor && `id-${cursor}`) =>
  ({ success: true, data: { items, cursor, cursor_id, has_more } });
const LIST = { notebooks: [{ id: 'nb-1', name: 'School' }], labelColors: { art: '#f00' }, editorModes: {}, notebookShares: {} };

let notesStore: typeof import('./notes').notesStore;
let noteDb: typeof import('../lib/noteDb');

beforeEach(async () => {
  vi.stubGlobal('localStorage', memoryStorage());
  openable.clear();
  openable.add('opens');
  incoming.clear();
  cache.clear();
  queue.clear();
  cryptoReady = true;
  who = ME;
  apiRequest.mockReset();
  openListOf.mockReset().mockReturnValue(LIST);
  vi.resetModules();
  (await import('../lib/account')).setTabAccount(ME);
  ({ notesStore } = await import('./notes'));
  noteDb = await import('../lib/noteDb');
  vi.mocked(noteDb.putNote).mockClear();
  vi.mocked(noteDb.putNotes).mockClear();
  vi.mocked(noteDb.removeNote).mockClear();
  vi.mocked(noteDb.queuePending).mockClear();
  vi.mocked(noteDb.removePending).mockClear();
});
afterEach(() => vi.unstubAllGlobals());

describe('what "Save my notes" reads', () => {
  it('every page to the end: the account\'s own notes and list, and nothing written anywhere', async () => {
    apiRequest
      .mockResolvedValueOnce(page([
        row('mine-1'),
        row('theirs', { user_id: OTHER }),
        row('trashed', { deleted: true }),
        { ...row('the-list'), item_type: 10 },
      ], '2026-10-02T00:00:00Z', true))
      .mockResolvedValueOnce(page([
        row('with-files'),
        row('locked', { wrapped_content_key: 'no key here' }),
        { ...row('their-list'), item_type: 10, user_id: OTHER },
      ], '2026-10-03T00:00:00Z', false));

    const read = await notesStore.readOwnNotes();

    expect(read?.notes.map(n => n.id)).toEqual(['mine-1', 'with-files']);
    expect(read?.notes[0]).toMatchObject({ title: 'title mine-1', body: 'body mine-1', foreignOwner: false });
    expect(read?.notes[1].hasAttachments).toBe(true);
    // Counted, so the file says it is missing.
    expect(read?.undecryptableNoteIds).toEqual(['locked']);
    // The account's own list rows only, opened (not adopted) by the notebooks store.
    expect(openListOf).toHaveBeenCalledTimes(1);
    expect(openListOf.mock.calls[0][0].map((r: { id: string }) => r.id)).toEqual(['the-list']);
    expect(read).toMatchObject(LIST);

    // Two GETs of the pull, the second from where the first ended.
    expect(apiRequest.mock.calls.map(c => [c[0], (c[1] as { method?: string } | undefined)?.method ?? 'GET'])).toEqual([
      ['/api/v1/sync/pull?since=1970-01-01T00%3A00%3A00Z&limit=100', 'GET'],
      ['/api/v1/sync/pull?since=2026-10-02T00%3A00%3A00Z&limit=100&since_id=id-2026-10-02T00%3A00%3A00Z', 'GET'],
    ]);
    // Nothing kept or queued here, and the page's notes are as they were.
    expect(noteDb.putNote).not.toHaveBeenCalled();
    expect(noteDb.putNotes).not.toHaveBeenCalled();
    expect(noteDb.removeNote).not.toHaveBeenCalled();
    expect(noteDb.queuePending).not.toHaveBeenCalled();
    expect(noteDb.removePending).not.toHaveBeenCalled();
    expect(notesStore.notes()).toEqual([]);
    expect(notesStore.undecryptableIds().size).toBe(0);
  });

  it('an account with no notes (never approved, usually) reads one empty page', async () => {
    openListOf.mockReturnValue(null);
    apiRequest.mockResolvedValueOnce(page([], null, false));
    expect(await notesStore.readOwnNotes()).toEqual({
      notes: [], undecryptableNoteIds: [], notebooks: [], labelColors: {}, editorModes: {}, notebookShares: {},
    });
    expect(apiRequest).toHaveBeenCalledTimes(1);
  });

  it('is null, not a short file, when a page fails or the server never moves on', async () => {
    apiRequest.mockResolvedValueOnce(page([row('mine-1')], '2026-10-02T00:00:00Z', true))
      .mockResolvedValueOnce({ success: false, status: 503 });
    expect(await notesStore.readOwnNotes()).toBeNull();

    apiRequest.mockReset().mockResolvedValue(page([row('mine-1')], '2026-10-02T00:00:00Z', true));
    expect(await notesStore.readOwnNotes()).toBeNull();
    expect(apiRequest).toHaveBeenCalledTimes(2);

    apiRequest.mockReset().mockResolvedValue(page([], null, true));
    expect(await notesStore.readOwnNotes()).toBeNull();
    expect(apiRequest).toHaveBeenCalledTimes(1);
  });

  it('asks nothing without the keys or a signed-in account', async () => {
    cryptoReady = false;
    expect(await notesStore.readOwnNotes()).toBeNull();
    cryptoReady = true;
    who = null;
    expect(await notesStore.readOwnNotes()).toBeNull();
    expect(apiRequest).not.toHaveBeenCalled();
  });
});
