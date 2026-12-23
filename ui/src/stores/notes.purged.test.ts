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

import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';

type Removal = Mock<(id: string) => Promise<void>>;

const { ME, db, inbox } = vi.hoisted(() => ({
  ME: '0e0e0e0e-0000-4000-8000-00000000000e',
  /** What the cache module was asked to do, and what it holds. */
  db: {
    cursor: null as string | null,
    rows: [] as unknown[],
    pending: [] as { id: string; op: string }[],
    removeNote: null as unknown as Removal,
    removeDraft: null as unknown as Removal,
    removePending: null as unknown as Removal,
  },
  /** Note ids the shares inbox lists: notes shared with this account. */
  inbox: new Set<string>(),
}));

/**
 * A note deleted for good on another device leaves this one: the server's records of such notes
 * come with a pull that sends `purged_since`, and a pull the server asks to reconcile drops the own
 * notes it did not return. Never what the server has not got yet.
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
  unwrapContentKeyWithVault: () => new Uint8Array(32).fill(1),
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
    loadFromSyncedItems: () => {}, gcEditorModes: () => {}, markNotebookItemsComplete: () => {}, markFullyPulled: () => {}, markPulled: () => {}, whenHoldsReady: async () => {},
    pruneAcceptances: async () => {}, rememberAcceptances: () => {}, hasPulled: () => false,
  },
}));
vi.mock('./sharesInbox', () => ({
  sharesInboxStore: {
    getByItemId: (id: string) => (inbox.has(id) ? { note: null } : undefined),
    load: async () => true, sharedNotebooks: () => [], listedNotebookIds: () => new Set<string>(), cannotAsk: () => {}, applyLocalEdit: () => {},
  },
}));
vi.mock('./auth', () => ({
  authStore: { user: () => ({ id: ME, email: 'me@example.test' }) },
  getCachedOwner: () => ME,
}));
vi.mock('../lib/noteDb', () => {
  db.removeNote = vi.fn(async (_id: string) => {});
  db.removeDraft = vi.fn(async (_id: string) => {});
  db.removePending = vi.fn(async (_id: string) => {});
  return {
    loadNotes: async () => db.rows,
    loadCursor: async () => db.cursor,
    loadCursorId: async () => null,
    putNote: vi.fn(async () => {}),
    putNotes: vi.fn(async () => {}),
    removeNote: (id: string) => db.removeNote(id),
    removeDraft: (id: string) => db.removeDraft(id),
    queuePending: vi.fn(async () => {}),
    removePending: (id: string) => db.removePending(id),
    listPending: async () => db.pending,
    getPending: async () => null,
    saveCursor: async (c: string) => { db.cursor = c; },
    saveCursorId: async () => {},
  };
});

const GONE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const KEPT = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const QUEUED = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const SHARED = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const OWNER = '22222222-2222-4222-8222-222222222222';
const T1 = '2026-12-22T08:00:00.000001Z';
const T0 = '2026-12-20T08:00:00.000001Z';
const FULL = `since=${encodeURIComponent('1970-01-01T00:00:00Z')}`;
const OPENED_MARK = `pingolin_note_opened_via_pulled.${ME}`;
const PURGED_KEY = `pingolin_note_purged_since.${ME}`;

const cached = (id: string, extra: Record<string, unknown> = {}) => ({
  id, title: id, body: '', noteType: 'text', color: null, isPinned: false, isArchived: false,
  labels: [], sortOrder: 0, editMode: 'rich', notebookId: null, hasAttachments: false, version: 1,
  createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', deleted: false,
  wrappedContentKey: 'own-wrap', wrappedContentKeyNonce: 'o-n', openedVia: 'vault', foreignOwner: false,
  ...extra,
});
const row = (id: string, userId = ME) => ({
  id, user_id: userId, item_type: 1,
  encrypted_content: JSON.stringify({ title: id }), content_nonce: 'n', version: 2,
  created_at: '2026-01-01T00:00:00Z', updated_at: '2026-12-21T00:00:00Z',
  deleted: false, circle_id: null, content_size: 1,
  wrapped_content_key: 'own-wrap', wrapped_content_key_nonce: 'o-n',
});
const answer = (items: unknown[], extra: Record<string, unknown> = {}, hasMore = false) =>
  ({ success: true, data: { items, cursor: '2026-12-21T00:00:00Z', cursor_id: KEPT, has_more: hasMore, ...extra } });
const pulls = () => apiRequest.mock.calls.map(c => String(c[0])).filter(u => u.startsWith('/api/v1/sync/pull'));
const ids = () => notesStore.notes().map(n => n.id).sort();

let local: Storage;
let notesStore: typeof import('./notes').notesStore;

async function boot() {
  vi.resetModules();
  (await import('../lib/account')).setTabAccount(ME);
  ({ notesStore } = await import('./notes'));
  await notesStore.hydrateFromCache();
}

beforeEach(() => {
  local = memoryStorage();
  vi.stubGlobal('localStorage', local);
  db.cursor = '2026-12-20T00:00:00Z';
  db.rows = [cached(GONE), cached(KEPT), cached(QUEUED), cached(SHARED, { openedVia: 'share', foreignOwner: true })];
  // A note made here whose create is still waiting: the server has never had it.
  db.pending = [{ id: QUEUED, op: 'create', note: cached(QUEUED) } as never];
  db.removeNote?.mockClear();
  db.removeDraft?.mockClear();
  db.removePending?.mockClear();
  inbox.clear();
  inbox.add(SHARED);
  apiRequest.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

describe('notes deleted for good on another device', () => {
  it('leave the list, the cache, the queue and the drafts when a pull names them', async () => {
    local.setItem(OPENED_MARK, '1');
    apiRequest.mockResolvedValue(answer([], { server_time: T1, purged: [GONE], reconcile: false }));
    await boot();
    expect(ids()).toContain(GONE);
    await notesStore.sync();
    expect(ids()).not.toContain(GONE);
    expect(db.removeNote).toHaveBeenCalledWith(GONE);
    expect(db.removeDraft).toHaveBeenCalledWith(GONE);
    expect(db.removePending).toHaveBeenCalledWith(GONE);
    expect([...notesStore.goneNotes()]).toEqual([GONE]);
    expect(local.getItem(PURGED_KEY)).toBe(T1);
  });

  it('are asked about with none at first, then from the last complete pull', async () => {
    local.setItem(OPENED_MARK, '1');
    apiRequest.mockResolvedValue(answer([], { server_time: T1, purged: [], reconcile: false }));
    await boot();
    await notesStore.sync();
    expect(pulls()[0]).toContain('purged_since=none');
    apiRequest.mockClear();
    await notesStore.sync();
    expect(pulls()[0]).toContain(`purged_since=${encodeURIComponent(T1)}`);
  });

  it('keep the time a device had, and drop nothing, when a page fails', async () => {
    local.setItem(PURGED_KEY, T0);
    apiRequest.mockResolvedValue(answer([]));
    apiRequest
      .mockResolvedValueOnce(answer([row(KEPT)], { server_time: T1, purged: [], reconcile: true }, true))
      .mockResolvedValueOnce({ success: false, status: 503 });
    await boot();
    await notesStore.sync();
    expect(pulls()[0]).toContain(FULL);
    expect(ids()).toContain(GONE);
    expect(local.getItem(PURGED_KEY)).toBe(T0);
  });

  it('drop on a full pull asked to reconcile what it did not return, never a waiting create or a share', async () => {
    apiRequest.mockResolvedValue(answer([row(KEPT)], { server_time: T1, purged: [], reconcile: true }));
    await boot();
    await notesStore.sync();
    expect(pulls()[0]).toContain(FULL);
    expect(ids()).toEqual([KEPT, QUEUED, SHARED].sort());
    expect(local.getItem(PURGED_KEY)).toBe(T1);
  });

  it('start a full pull when a pull that is not full is asked to reconcile, and drop there', async () => {
    local.setItem(OPENED_MARK, '1');
    apiRequest.mockResolvedValue(answer([row(KEPT)], { server_time: T1, purged: [], reconcile: true }));
    await boot();
    await notesStore.sync();
    await vi.waitFor(() => expect(ids()).not.toContain(GONE));
    expect(pulls()[0]).not.toContain(FULL);
    expect(pulls().some(u => u.includes(FULL))).toBe(true);
    expect(ids()).toContain(QUEUED);
  });

  it('are never dropped by inference when the server does not ask: an older server, or reconcile off', async () => {
    local.setItem(PURGED_KEY, T0);
    apiRequest.mockResolvedValue(answer([row(KEPT)], { server_time: T1, purged: [], reconcile: false }));
    await boot();
    await notesStore.sync();
    expect(pulls()[0]).toContain(FULL);
    expect(ids()).toContain(GONE);

    apiRequest.mockReset();
    apiRequest.mockResolvedValue(answer([row(KEPT)]));
    await boot();
    await notesStore.sync();
    expect(ids()).toContain(GONE);
    expect(local.getItem(PURGED_KEY)).toBe(T1);
  });

  it('are asked about at once when a write to an own note is refused, once a minute, never for a share', async () => {
    local.setItem(OPENED_MARK, '1');
    apiRequest.mockResolvedValue(answer([], { server_time: T1, purged: [], reconcile: false }));
    await boot();
    notesStore.askWhetherGone(GONE);
    await vi.waitFor(() => expect(pulls().length).toBeGreaterThan(0));
    await notesStore.sync();
    apiRequest.mockClear();
    notesStore.askWhetherGone(GONE);
    notesStore.askWhetherGone(SHARED);
    await new Promise(r => setTimeout(r, 20));
    expect(pulls()).toEqual([]);
  });

  it('take their reminders and the shares they still owed with them', async () => {
    const reminders = await import('./reminders');
    reminders.remindersStore.take([
      { id: 'r1', itemId: GONE, triggerAt: '2026-12-30T08:00:00Z', fired: false, dismissed: false } as never,
      { id: 'r2', itemId: KEPT, triggerAt: '2026-12-30T08:00:00Z', fired: false, dismissed: false } as never,
    ]);
    reminders.remindersStore.forgetNote(GONE);
    expect(reminders.remindersStore.reminders().map(r => r.id)).toEqual(['r2']);

    (await import('../lib/account')).setTabAccount(ME);
    const unsent = await import('../lib/unsentShares');
    unsent.rememberUnsent(GONE, OWNER, 'a@example.test', [...unsent.RETRYABLE][0]);
    unsent.rememberUnsent(KEPT, OWNER, 'a@example.test', [...unsent.RETRYABLE][0]);
    unsent.forgetUnsentNote(GONE);
    expect(unsent.unsentShares().map(e => e.noteId)).toEqual([KEPT]);
  });

  it('spare a note the server changed in the last ten minutes of its time', async () => {
    db.rows = [cached(GONE, { updatedAt: '2026-12-22T07:55:00.000Z' }), cached(KEPT)];
    db.pending = [];
    apiRequest.mockResolvedValue(answer([row(KEPT)], { server_time: T1, purged: [], reconcile: true }));
    await boot();
    await notesStore.sync();
    expect(ids()).toContain(GONE);
    expect(local.getItem(PURGED_KEY)).toBe(T1);
  });

  it('keep words written here and never sent as a note of their own, never a tick', async () => {
    const before = cached(GONE, { title: 'Plan', body: 'first line' });
    const ticked = cached(KEPT, { noteType: 'checklist', checklistItems: [{ text: 'milk', checked: false }] });
    db.rows = [before, ticked, cached(QUEUED)];
    db.pending = [
      { id: GONE, op: 'update', note: { ...before, body: 'first line and more' }, base: before } as never,
      { id: KEPT, op: 'update', note: { ...ticked, checklistItems: [{ text: 'milk', checked: true }] }, base: ticked } as never,
    ];
    local.setItem(OPENED_MARK, '1');
    apiRequest.mockImplementation(async (url: string, init?: { method?: string; body?: { id?: string } }) => {
      if (url.startsWith('/api/v1/items') && init?.method === 'POST') {
        return { success: true, data: { id: init.body?.id, version: 1, updated_at: '2026-12-22T08:01:00Z', created_at: '2026-12-22T08:01:00Z' } };
      }
      return answer([], { server_time: T1, purged: [GONE, KEPT], reconcile: false });
    });
    await boot();
    await notesStore.sync();
    const titles = notesStore.notes().map(n => n.title);
    expect(ids()).not.toContain(GONE);
    expect(ids()).not.toContain(KEPT);
    expect(titles.filter(t => /conflict copy/i.test(t ?? ''))).toEqual(['Plan (conflict copy)']);
    expect(notesStore.notes().find(n => n.title === 'Plan (conflict copy)')?.body).toBe('first line and more');
  });

  it('keep an open window\'s unsaved words as a note of their own', async () => {
    db.pending = [];
    local.setItem(OPENED_MARK, '1');
    apiRequest.mockImplementation(async (url: string, init?: { method?: string; body?: { id?: string } }) => {
      if (url.startsWith('/api/v1/items') && init?.method === 'POST') {
        return { success: true, data: { id: init.body?.id, version: 1, updated_at: '2026-12-22T08:01:00Z', created_at: '2026-12-22T08:01:00Z' } };
      }
      return answer([], { server_time: T1, purged: [GONE], reconcile: false });
    });
    await boot();
    const open = notesStore.notes().find(n => n.id === GONE)!;
    const unregister = notesStore.openWindowHolds(GONE, () => ({
      note: { ...open, title: 'Typed', body: 'words in the window' },
      saved: { title: open.title, body: open.body },
    }));
    await notesStore.sync();
    unregister();
    expect(ids()).not.toContain(GONE);
    expect(notesStore.notes().some(n => n.title === 'Typed (conflict copy)' && n.body === 'words in the window')).toBe(true);
  });

  it('are asked about from the time the cache was read, not a time another tab stored since', async () => {
    local.setItem(OPENED_MARK, '1');
    local.setItem(PURGED_KEY, T0);
    apiRequest.mockResolvedValue(answer([], { server_time: T1, purged: [], reconcile: false }));
    await boot();
    local.setItem(PURGED_KEY, T1);
    await notesStore.sync();
    expect(pulls()[0]).toContain(`purged_since=${encodeURIComponent(T0)}`);
  });
});
