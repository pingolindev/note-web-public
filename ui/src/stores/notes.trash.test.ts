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

const { ME, OTHER, marks } = vi.hoisted(() => ({
  ME: '0e0e0e0e-0000-4000-8000-00000000000e',
  OTHER: '22222222-2222-4222-8222-222222222222',
  /** This page's pulls, as the notebooks store records them (markPulled / markFullyPulled). */
  marks: { any: false, full: false },
}));

/**
 * The Trash shows what the server holds in it, not only what this page load saw
 * go there.
 *
 * This browser's cache keeps no trashed note (the sync and deleteNote drop it),
 * a page load's memory starts from that cache, and a pull from the cursor
 * brings only what changed since. From those alone the Trash would hold what
 * one page load saw go there, and be empty at the next. Shown, the Trash asks
 * for a full pull, which brings every row, the trash included. "Delete forever"
 * asks the server to delete the note: taken off this page alone, it would stay
 * in the server's Trash, and that pull would bring it back.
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
vi.mock('../lib/apiClient', () => ({ apiRequest: (...a: unknown[]) => apiRequest(...a) }));
vi.mock('../lib/crypto', () => ({
  isCryptoReady: () => true,
  generateContentKey: () => new Uint8Array(32).fill(1),
  wrapContentKeyWithVault: () => ({ wrappedKey: 'w', nonce: 'wn' }),
  // Only the wrap 'opens' opens here: someone else's note has a wrap of theirs.
  unwrapContentKeyWithVault: (wrap: string) => (wrap === 'opens' ? new Uint8Array(32).fill(1) : null),
  encryptWithContentKey: (plaintext: string) => ({ ciphertext: plaintext, nonce: 'n' }),
  decryptWithContentKey: (d: { ciphertext: string }) => d.ciphertext,
  encryptNote: (plaintext: string) => ({ ciphertext: plaintext, nonce: 'n' }),
  decryptNote: () => { throw new Error('vault-direct decrypt fails in this file'); },
  getPinnedUserKeys: () => null,
}));
vi.mock('../lib/previousIdentities', () => ({ ensurePreviousIdentities: async () => 0 }));
vi.mock('../lib/shareUtils', () => ({
  shareNoteWithRecipientResult: vi.fn(async () => ({ ok: true })),
  unshareNoteWithRecipient: vi.fn(async () => true),
  rotateContentKey: vi.fn(async () => ({ rotated: true })),
}));
vi.mock('./notebooks', () => ({
  notebooksStore: {
    hasNotebookItem: () => false, learnNotebookItem: async () => false, notebookItemState: async () => 'none', getNotebookShares: () => [], notebooks: () => [], membersOf: () => [],
    loadFromSyncedItems: () => {}, gcEditorModes: () => {}, markNotebookItemsComplete: () => {},
    markPulled: () => { marks.any = true; },
    markFullyPulled: () => { marks.full = true; },
    hasPulled: (full = false) => (full ? marks.full : marks.any),
    whenHoldsReady: async () => {},
    pruneAcceptances: async () => {}, rememberAcceptances: () => {},
  },
}));
// The note f1 came to us with a share: the key its sender sealed for us opens it.
vi.mock('./sharesInbox', () => ({
  sharesInboxStore: {
    getByItemId: (id: string) => (id === 'f1' ? { itemId: 'f1', contentKey: new Uint8Array(32).fill(2) } : undefined),
    load: async () => true, sharedNotebooks: () => [], listedNotebookIds: () => new Set<string>(), cannotAsk: () => {}, applyLocalEdit: () => {},
  },
}));
vi.mock('./auth', () => ({
  authStore: { user: () => ({ id: ME, email: 'me@example.test' }) },
  getCachedOwner: () => ME,
}));
let cursor: string | null = null;
let cachedRows: unknown[] = [];
vi.mock('../lib/noteDb', () => ({
  loadNotes: async () => cachedRows,
  loadCursor: async () => cursor,
  loadCursorId: async () => null,
  putNote: vi.fn(async () => {}),
  putNotes: vi.fn(async () => {}),
  removeNote: vi.fn(async () => {}),
  queuePending: vi.fn(async () => {}),
  removePending: vi.fn(async () => {}),
  listPending: async () => [],
  getPending: async () => null,
  saveCursor: async (c: string) => { cursor = c; },
  saveCursorId: async () => {},
}));

const FULL = `since=${encodeURIComponent('1970-01-01T00:00:00Z')}`;
const row = (id: string, o: { owner?: string; wrap?: string; deleted?: boolean } = {}) => ({
  id, user_id: o.owner ?? ME, item_type: 1,
  encrypted_content: JSON.stringify({ title: id }), content_nonce: 'n', version: 2,
  created_at: '2026-01-01T00:00:00Z', updated_at: '2026-10-01T00:00:00Z',
  deleted: o.deleted ?? false, circle_id: null, content_size: 1,
  wrapped_content_key: o.wrap ?? 'opens', wrapped_content_key_nonce: 'w-n',
  notebook_id: null,
});
const page = (items: unknown[]) =>
  ({ success: true, data: { items, cursor: '2026-10-01T00:00:00Z', cursor_id: 'c', has_more: false } });
const pulls = () => apiRequest.mock.calls.map(c => String(c[0])).filter(u => u.startsWith('/api/v1/sync/pull'));
/** What the server holds: n1 live; n2, a list, and n3, a board, in the Trash; f1, someone else's note shared with
 *  us, in their Trash. */
const SERVER = [
  row('n1'), row('n2', { deleted: true }), row('n3', { deleted: true }),
  row('f1', { owner: OTHER, wrap: 'theirs', deleted: true }),
];

let notesStore: typeof import('./notes').notesStore;

/** A page load: a new session (no pull yet), memory from the cache. */
async function boot() {
  vi.resetModules();
  marks.any = false;
  marks.full = false;
  (await import('../lib/account')).setTabAccount(ME);
  ({ notesStore } = await import('./notes'));
  await notesStore.hydrateFromCache();
}

const trashed = () => notesStore.trashNotes().map(n => n.id).sort();

beforeEach(() => {
  const local = memoryStorage();
  // This account had its one-time full pull on an earlier load: a sync here pulls from the cursor.
  local.setItem(`pingolin_note_opened_via_pulled.${ME}`, '1');
  vi.stubGlobal('localStorage', local);
  cursor = '2026-10-02T00:00:00Z';
  // The cache a page load starts from: the live note only. The trashed ones were dropped from it (notes.ts sync).
  cachedRows = [{
    id: 'n1', title: 'n1', body: '', noteType: 'text', color: null, isPinned: false, isArchived: false,
    labels: [], sortOrder: 0, editMode: 'rich', notebookId: null, hasAttachments: false, version: 2,
    createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-10-01T00:00:00Z', deleted: false,
    wrappedContentKey: 'opens', wrappedContentKeyNonce: 'w-n', openedVia: 'vault',
  }];
  apiRequest.mockReset();
  apiRequest.mockImplementation(async (url: string) => {
    if (url.startsWith('/api/v1/sync/pull')) return url.includes(FULL) ? page(SERVER) : page([]);
    return { success: true, status: 200, data: {} };
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('the Trash', () => {
  it('on a page load after the one that trashed the notes, shown, pulls in full and holds them all', async () => {
    await boot();
    await notesStore.sync();
    // The page load starts without them, and the pull from the cursor brings nothing: an empty
    // Trash.
    expect(pulls()[0]).not.toContain(FULL);
    expect(trashed()).toEqual([]);
    expect(notesStore.trashComplete()).toBe(false);

    notesStore.showTrash();
    await vi.waitFor(() => expect(pulls()).toHaveLength(2));
    expect(pulls()[1]).toContain(FULL);
    await vi.waitFor(() => expect(trashed()).toEqual(['n2', 'n3']));
    expect(notesStore.trashComplete()).toBe(true);
  });

  it('asks nothing more of a page load that has pulled in full already', async () => {
    cursor = null;
    await boot();
    await notesStore.sync();
    expect(pulls()[0]).toContain(FULL);
    expect(notesStore.trashComplete()).toBe(true);

    notesStore.showTrash();
    await new Promise(r => setTimeout(r, 20));
    expect(pulls()).toHaveLength(1);
    expect(trashed()).toEqual(['n2', 'n3']);
  });

  it("holds the account's own notes only: a note someone else trashed is not ours to restore or delete", async () => {
    cursor = null;
    await boot();
    await notesStore.sync();
    // f1 is in memory, opened with its share's key, and trashed by its owner.
    const f1 = notesStore.notes().find(n => n.id === 'f1');
    expect(f1?.deleted).toBe(true);
    expect(f1?.openedVia).toBe('share');
    expect(trashed()).toEqual(['n2', 'n3']);
  });
});

describe('Delete forever', () => {
  async function trashShown() {
    cursor = null;
    await boot();
    await notesStore.sync();
    expect(trashed()).toEqual(['n2', 'n3']);
  }
  const purges = () => apiRequest.mock.calls.filter(c => String(c[0]).startsWith('/api/v1/trash'));

  it('asks the server to delete the note, then forgets it here', async () => {
    await trashShown();
    await expect(notesStore.permanentlyDelete('n2')).resolves.toBe(true);
    expect(purges()).toEqual([['/api/v1/trash/n2', expect.objectContaining({ method: 'DELETE' })]]);
    expect(notesStore.notes().some(n => n.id === 'n2')).toBe(false);
    expect(trashed()).toEqual(['n3']);
  });

  it('forgets a note the server no longer holds (404) all the same', async () => {
    await trashShown();
    apiRequest.mockImplementation(async (url: string) => (url.startsWith('/api/v1/trash/')
      ? { success: false, status: 404, error: 'Item not found' }
      : page([])));
    await expect(notesStore.permanentlyDelete('n2')).resolves.toBe(true);
    expect(trashed()).toEqual(['n3']);
  });

  it('keeps the note in the Trash when the server could not be asked', async () => {
    await trashShown();
    apiRequest.mockImplementation(async (url: string) => (url.startsWith('/api/v1/trash/')
      ? { success: false, status: 503, error: 'Service unavailable' }
      : page([])));
    await expect(notesStore.permanentlyDelete('n2')).resolves.toBe(false);
    expect(trashed()).toEqual(['n2', 'n3']);
  });
});
