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

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mergeChecklist } from '../lib/checklistMerge';
import { itemsToMarkdown, type ChecklistItem } from '../lib/checklistItems';
import type { NoteItem } from './notes';

const { ME } = vi.hoisted(() => ({ ME: '0e0e0e0e-0000-4000-8000-00000000000e' }));

/**
 * A shared checklist open in two windows: the second save is refused (409)
 * and the two edits are put together and saved on the newer version, with no
 * conflict copy. A window of a shared note that saved against the store's
 * newest version (no `basedOn`) would have the server take it, and the other
 * person's change would be gone.
 *
 * And a conflict copy keeps the fields another client wrote (`extras`), as
 * the phone apps' copies do.
 */

const apiRequest = vi.fn();
vi.mock('../lib/apiClient', () => ({ apiRequest: (...a: unknown[]) => apiRequest(...a) }));
// Ciphertext IS the plaintext here; the store's crypto is not under test.
vi.mock('../lib/crypto', () => ({
  isCryptoReady: () => true,
  generateContentKey: () => new Uint8Array(32).fill(1),
  wrapContentKeyWithVault: () => ({ wrappedKey: 'wrap', nonce: 'wrapn' }),
  unwrapContentKeyWithVault: () => new Uint8Array(32).fill(1),
  encryptWithContentKey: (plaintext: string) => ({ ciphertext: plaintext, nonce: 'n' }),
  decryptWithContentKey: (d: { ciphertext: string }) => d.ciphertext,
  encryptNote: (plaintext: string) => ({ ciphertext: plaintext, nonce: 'n' }),
  decryptNote: (d: { ciphertext: string }) => d.ciphertext,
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
    hasNotebookItem: () => false, learnNotebookItem: async () => false, notebookItemState: async () => 'none',
    getNotebookShares: () => [],
    membersOf: () => [],
    loadFromSyncedItems: () => {},
    gcEditorModes: () => {},
    markNotebookItemsComplete: () => {}, markFullyPulled: () => {}, markPulled: () => {}, whenHoldsReady: async () => {},
    pruneAcceptances: async () => {}, rememberAcceptances: () => {},
  },
}));
const inboxEntry = vi.fn();
vi.mock('./sharesInbox', () => ({
  sharesInboxStore: {
    getByItemId: (id: string) => inboxEntry(id),
    load: async () => true,
    sharedNotebooks: () => [], listedNotebookIds: () => new Set<string>(), cannotAsk: () => {},
    applyLocalEdit: () => {},
  },
}));
vi.mock('./auth', () => ({
  authStore: { user: () => ({ id: ME, email: 'me@example.test' }) },
  getCachedOwner: () => ME,
}));
const cached: unknown[] = [];
vi.mock('../lib/noteDb', () => ({
  loadNotes: async () => cached,
  loadCursor: async () => null,
  loadCursorId: async () => null,
  putNote: vi.fn(async () => {}),
  putNotes: vi.fn(async () => {}),
  removeNote: vi.fn(async () => {}),
  queuePending: vi.fn(async () => {}),
  removePending: vi.fn(async () => {}),
  listPending: async () => [],
  getPending: async () => null,
  saveCursor: async () => {},
  saveCursorId: async () => {},
}));

const NOTE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OWNER = '0b0b0b0b-0000-4000-8000-00000000000b';

const milk: ChecklistItem = { id: 'm', text: 'milk', checked: false };
const eggs: ChecklistItem = { id: 'e', text: 'eggs', checked: false };
const jam: ChecklistItem = { id: 'j', text: 'jam', checked: false };
const tea: ChecklistItem = { id: 't', text: 'tea', checked: false };
const BASE = [milk, eggs];

type Call = { url: string; method: string; body?: any };
const calls: Call[] = [];
const puts = () => calls.filter(c => c.method === 'PUT' && c.url === `/api/v1/items/${NOTE}`);
const creates = () => calls.filter(c => c.method === 'POST' && c.url === '/api/v1/items');
const sealed = (c: Call) => JSON.parse(c.body.encrypted_content);

function card(over: Partial<NoteItem> = {}): NoteItem {
  return {
    id: NOTE, title: 'Shopping', body: itemsToMarkdown(BASE), noteType: 'checklist', color: null,
    isPinned: false, isArchived: false, labels: [], checklistItems: BASE, sortOrder: 0, editMode: 'rich',
    notebookId: null, hasAttachments: false, version: 3,
    createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-02T00:00:00Z', deleted: false,
    wrappedContentKey: 'wrap', wrappedContentKeyNonce: 'wrapn', isShared: true,
    ...over,
  };
}

function serverRow(version: number, items: ChecklistItem[], over: Record<string, unknown> = {}, content: Record<string, unknown> = {}) {
  return {
    id: NOTE, user_id: ME, item_type: 1,
    encrypted_content: JSON.stringify({
      title: 'Shopping', body: itemsToMarkdown(items), note_type: 'checklist', checklist_items: items, labels: [],
      ...content,
    }),
    content_nonce: 'n', version,
    created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-03T00:00:00Z',
    deleted: false, circle_id: null, content_size: 1,
    wrapped_content_key: 'wrap', wrapped_content_key_nonce: 'wrapn',
    shared_by_me: true, shared_with_count: 1, content_key_generation: 1,
    ...over,
  };
}

/**
 * The server: a version and its list. A PUT on another version is refused.
 * `others[k]`, when there is one, is saved by someone else just before the
 * k-th PUT arrives (null: nobody). `content` is more of what its note holds.
 */
function server(
  start: { version: number; items: ChecklistItem[] },
  others: (ChecklistItem[] | null)[] = [],
  over: Record<string, unknown> = {},
  content: Record<string, unknown> = {},
) {
  const now = { ...start };
  apiRequest.mockImplementation(async (url: string, opts?: { method?: string; body?: any }) => {
    const c = { url, method: opts?.method ?? 'GET', body: opts?.body };
    calls.push(c);
    if (c.method === 'PUT' && url === `/api/v1/items/${NOTE}`) {
      const next = others.shift();
      if (next) { now.version += 1; now.items = next; }
      if (c.body.expected_version !== now.version) return { success: false, status: 409, error_code: 'item_version_conflict', error: 'conflict' };
      now.version += 1;
      now.items = sealed(c).checklist_items;
      return { success: true, data: serverRow(now.version, now.items, over, content) };
    }
    if (c.method === 'GET' && url === `/api/v1/items/${NOTE}`) return { success: true, data: serverRow(now.version, now.items, over, content) };
    if (c.method === 'POST' && url === '/api/v1/items') return { success: true, data: serverRow(1, [], { id: c.body.id }) };
    if (url.startsWith('/api/v1/sync/pull')) return { success: true, data: { items: [], cursor: null, cursor_id: null, has_more: false } };
    return { success: true, data: [] };
  });
  return now;
}

/** What the note window does on a 409 for a checklist (NoteModal saveNow): put the two together. */
function windowMerge(base: ChecklistItem[], sent: ChecklistItem[]) {
  return (theirs: NoteItem) => {
    const put = mergeChecklist(
      { title: 'Shopping', items: base, labels: [], color: null, notebookId: null },
      { title: 'Shopping', items: sent, labels: [], color: null, notebookId: null },
      { title: theirs.title, items: theirs.checklistItems ?? [], labels: theirs.labels, color: theirs.color, notebookId: theirs.notebookId },
    );
    return put && { title: put.title, body: itemsToMarkdown([...put.items]), checklistItems: [...put.items], labels: [...put.labels], color: put.color, notebookId: put.notebookId };
  };
}

/** The window's save: its list, based on the version it came from. */
const save = (sent: ChecklistItem[], basedOn = 3, base = BASE) => notesStore.updateNote(NOTE, {
  title: 'Shopping', body: itemsToMarkdown(sent), checklistItems: sent, labels: [], color: null, notebookId: null,
}, false, basedOn, windowMerge(base, sent));

const shown = (items: ChecklistItem[]) => [
  ...items.filter(i => !i.checked).map(i => i.text), '|', ...items.filter(i => i.checked).map(i => i.text),
];

let notesStore: typeof import('./notes').notesStore;

async function load(note: NoteItem) {
  cached.length = 0;
  cached.push(note);
  vi.resetModules();
  ({ notesStore } = await import('./notes'));
  await notesStore.hydrateFromCache();
}

beforeEach(async () => {
  vi.clearAllMocks();
  calls.length = 0;
  inboxEntry.mockReturnValue(undefined);
  await load(card());
});

describe('a shared checklist saved on an older version', () => {
  it('is put together with the newer one and saved on it: both changes stay, no copy', async () => {
    // The other person added jam (version 4); this window ticked milk on version 3.
    const now = server({ version: 4, items: [milk, eggs, jam] });
    expect(await save([eggs, { ...milk, checked: true }])).toBe(true);

    expect(puts().map(p => p.body.expected_version)).toEqual([3, 4]);
    expect(creates()).toHaveLength(0);
    expect(shown(now.items)).toEqual(['eggs', 'jam', '|', 'milk']);
    expect(sealed(puts()[1]).body).toBe(itemsToMarkdown(now.items));
    const row = notesStore.notes().find(n => n.id === NOTE)!;
    expect(row.version).toBe(5);
    expect(shown(row.checklistItems!)).toEqual(['eggs', 'jam', '|', 'milk']);
  });

  it('is put together again when someone saves while it is on its way', async () => {
    // jam is on the server already; tea is saved by a third window just before our second try.
    const now = server({ version: 4, items: [milk, eggs, jam] }, [null, [milk, eggs, jam, tea]]);
    expect(await save([eggs, { ...milk, checked: true }])).toBe(true);
    expect(creates()).toHaveLength(0);
    expect(shown(now.items)).toEqual(['eggs', 'jam', 'tea', '|', 'milk']);
  });

  it('a real clash is kept as a conflict copy, as before', async () => {
    server({ version: 4, items: [{ ...milk, text: 'oat milk' }, eggs] });
    expect(await save([{ ...milk, text: 'whole milk' }, eggs])).toBe(true);
    expect(creates()).toHaveLength(1);
    const copy = sealed(creates()[0]);
    expect(copy.title).toBe('Shopping (conflict copy)');
    expect(copy.checklist_items.map((i: ChecklistItem) => i.text)).toEqual(['whole milk', 'eggs']);
    // The original is the server's.
    expect(notesStore.notes().find(n => n.id === NOTE)!.checklistItems!.map(i => i.text)).toEqual(['oat milk', 'eggs']);
  });

  it('refused every time: put together a few times, then a copy keeps ours', async () => {
    const always = Array.from({ length: 10 }, (_, i) => [milk, eggs, { id: `x${i}`, text: `item ${i}`, checked: false }]);
    server({ version: 4, items: [milk, eggs, jam] }, always);
    expect(await save([eggs, { ...milk, checked: true }])).toBe(true);
    expect(puts()).toHaveLength(4);
    expect(creates()).toHaveLength(1);
  });

  it('on a note shared with us, the same', async () => {
    const shared = card({ openedVia: 'share', foreignOwner: true, isShared: false, ownerNotebookId: 'owners-nb', notebookId: null });
    await load(shared);
    inboxEntry.mockReturnValue({ note: shared, contentKey: new Uint8Array(32).fill(2), permission: 'edit' });
    const now = server({ version: 4, items: [milk, eggs, jam] }, [], { user_id: OWNER, shared_by_me: false }, { notebook_id: 'owners-nb' });
    expect(await save([eggs, { ...milk, checked: true }])).toBe(true);
    expect(puts().map(p => p.body.expected_version)).toEqual([3, 4]);
    expect(creates()).toHaveLength(0);
    expect(shown(now.items)).toEqual(['eggs', 'jam', '|', 'milk']);
    // And the owner's notebook stays the owner's.
    expect(sealed(puts()[1]).notebook_id).toBe('owners-nb');
  });

  it('a save without a merge (a text note) still makes a copy', async () => {
    await load(card({ noteType: 'text', checklistItems: undefined, body: 'first' }));
    server({ version: 4, items: [] });
    expect(await notesStore.updateNote(NOTE, { body: 'mine' }, false, 3)).toBe(true);
    expect(creates()).toHaveLength(1);
  });
});

describe('a conflict copy', () => {
  it('keeps the fields another client wrote', async () => {
    const future = { board: { columns: ['To do', 'Done'] }, from_ios: 1 };
    await load(card({ noteType: 'text', checklistItems: undefined, body: 'first', extras: future }));
    server({ version: 4, items: [] });
    expect(await notesStore.updateNote(NOTE, { body: 'mine' }, false, 3)).toBe(true);
    expect(creates()).toHaveLength(1);
    const copy = sealed(creates()[0]);
    expect(copy).toMatchObject(future);
    expect(copy.body).toBe('mine');
    // Its card keeps them too, so its next save does.
    const kept = notesStore.notes().find(n => n.id === creates()[0].body.id);
    expect(kept?.extras).toEqual(future);
  });

  it('our own fields win over a stale copy of one among them', async () => {
    await load(card({ noteType: 'text', checklistItems: undefined, body: 'first', extras: { title: 'stale', kept: true } }));
    server({ version: 4, items: [] });
    await notesStore.updateNote(NOTE, { body: 'mine' }, false, 3);
    const copy = sealed(creates()[0]);
    expect(copy.title).toBe('Shopping (conflict copy)');
    expect(copy.kept).toBe(true);
  });
});
