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
import * as Y from 'yjs';
import { itemsToMarkdown, type ChecklistItem } from '../lib/checklistItems';
import { addCard, encodeState, loadBoard, newBoardState, readBoard } from '../lib/board/model';
import { stateFromBase64, stateToBase64 } from '../lib/board/session';
import type { NoteItem } from './notes';

const { ME } = vi.hoisted(() => ({ ME: '0e0e0e0e-0000-4000-8000-00000000000e' }));

/**
 * An edit made offline waits in the queue and is sent later. It can't be
 * sent as the whole card on whatever version the store holds by then: on a
 * page's first load the sync runs before the queue, so the store holds the
 * server's newer row, and the edit would go in over it. What another device
 * had changed meanwhile would be gone, with no conflict and no copy.
 *
 * So the edit waits with the version it was made on and the note as it was,
 * and its replay is checked against that version: a newer one on the server
 * is put together with it (lib/noteMerge), and only a real clash is kept as a
 * copy. Never written over.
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
vi.mock('./sharesInbox', () => ({
  sharesInboxStore: {
    getByItemId: () => undefined,
    load: async () => true,
    sharedNotebooks: () => [], listedNotebookIds: () => new Set<string>(), cannotAsk: () => {},
    applyLocalEdit: () => {},
  },
}));
vi.mock('./auth', () => ({
  authStore: { user: () => ({ id: ME, email: 'me@example.test' }) },
  getCachedOwner: () => ME,
}));
// The offline queue, kept in memory as IndexedDB keeps it: one entry a note.
const cached: unknown[] = [];
const queue = new Map<string, any>();
vi.mock('../lib/noteDb', () => ({
  loadNotes: async () => cached,
  loadCursor: async () => null,
  loadCursorId: async () => null,
  putNote: vi.fn(async () => {}),
  putNotes: vi.fn(async () => {}),
  removeNote: vi.fn(async () => {}),
  queuePending: vi.fn(async (e: any) => { queue.set(e.id, structuredClone(e)); }),
  removePending: vi.fn(async (id: string) => { queue.delete(id); }),
  listPending: async () => [...queue.values()].map(e => structuredClone(e)),
  getPending: async (id: string) => (queue.has(id) ? structuredClone(queue.get(id)) : null),
  countPending: async () => queue.size,
  saveCursor: async () => {},
  saveCursorId: async () => {},
}));

const NOTE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

type Call = { url: string; method: string; body?: any };
const calls: Call[] = [];
const puts = () => calls.filter(c => c.method === 'PUT' && c.url === `/api/v1/items/${NOTE}`);
const creates = () => calls.filter(c => c.method === 'POST' && c.url === '/api/v1/items');
const sealed = (c: Call) => JSON.parse(c.body.encrypted_content);

/** The server's note: its version and what it holds. Offline: nothing answers. */
const server = { version: 3, doc: {} as Record<string, unknown>, offline: false };

function serverRow() {
  return {
    id: NOTE, user_id: ME, item_type: 1,
    encrypted_content: JSON.stringify(server.doc),
    content_nonce: 'n', version: server.version,
    created_at: '2026-12-01T00:00:00Z', updated_at: `2026-12-0${Math.min(9, server.version)}T00:00:00Z`,
    deleted: false, circle_id: null, content_size: 1,
    wrapped_content_key: 'wrap', wrapped_content_key_nonce: 'wrapn',
    shared_by_me: false, shared_with_count: 0, content_key_generation: 1,
  };
}

/** Another device saves this over the server's note. */
function elsewhere(change: Record<string, unknown>) {
  server.doc = { ...server.doc, ...change };
  server.version += 1;
}

function route() {
  apiRequest.mockImplementation(async (url: string, opts?: { method?: string; body?: any }) => {
    const c = { url, method: opts?.method ?? 'GET', body: opts?.body };
    calls.push(c);
    if (server.offline) return { success: false, error: 'offline' };
    if (c.method === 'PUT' && url === `/api/v1/items/${NOTE}`) {
      if (c.body.expected_version !== server.version) return { success: false, status: 409, error_code: 'item_version_conflict', error: 'conflict' };
      server.doc = sealed(c);
      server.version += 1;
      return { success: true, data: serverRow() };
    }
    if (c.method === 'GET' && url === `/api/v1/items/${NOTE}`) return { success: true, data: serverRow() };
    if (c.method === 'POST' && url === '/api/v1/items') {
      return { success: true, data: { ...serverRow(), id: c.body.id, version: 1, encrypted_content: c.body.encrypted_content } };
    }
    if (url.startsWith('/api/v1/sync/pull')) {
      return { success: true, data: { items: [serverRow()], cursor: null, cursor_id: null, has_more: false } };
    }
    return { success: true, data: [] };
  });
}

let notesStore: typeof import('./notes').notesStore;

function card(doc: Record<string, unknown>): NoteItem {
  return {
    id: NOTE, title: String(doc.title ?? ''), body: String(doc.body ?? ''), noteType: String(doc.note_type ?? 'text'),
    color: null, isPinned: !!doc.is_pinned, isArchived: false, labels: (doc.labels as string[]) ?? [],
    checklistItems: doc.checklist_items as ChecklistItem[] | undefined, sortOrder: 0, editMode: 'rich',
    notebookId: null, hasAttachments: false, version: server.version,
    createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-02T00:00:00Z', deleted: false,
    wrappedContentKey: 'wrap', wrappedContentKeyNonce: 'wrapn',
    ...(typeof doc.board_state === 'string' ? { boardState: doc.board_state } : {}),
  };
}

async function start(doc: Record<string, unknown>) {
  server.version = 3;
  server.doc = { title: 'Shopping', note_type: 'text', labels: [], is_pinned: false, ...doc };
  server.offline = false;
  cached.length = 0;
  cached.push(card(server.doc));
  vi.resetModules();
  ({ notesStore } = await import('./notes'));
  await notesStore.hydrateFromCache();
}

const row = () => notesStore.notes().find(n => n.id === NOTE)!;
const lines = (...l: string[]) => l.join('\n');
/** The page loads again, as after being offline: the sync first, then the queue (NotesView). */
async function nextLoad() {
  server.offline = false;
  await notesStore.sync();
  await notesStore.flushPending();
}

beforeEach(() => {
  vi.clearAllMocks();
  calls.length = 0;
  queue.clear();
  route();
});

describe('an edit made offline, sent after the note changed elsewhere', () => {
  it('keeps both: the other device\'s line and ours', async () => {
    await start({ body: lines('milk', 'eggs', 'bread') });
    server.offline = true;
    expect(await notesStore.updateNote(NOTE, { body: lines('milk', 'EGGS', 'bread') })).toBe(false);
    const queued = structuredClone(queue.get(NOTE));

    elsewhere({ body: lines('milk', 'eggs', 'bread', 'jam') });
    await nextLoad();

    expect(server.doc.body).toBe(lines('milk', 'EGGS', 'bread', 'jam'));
    expect(puts().map(p => p.body.expected_version).slice(-2)).toEqual([3, 4]);
    expect(creates()).toHaveLength(0);
    expect(queue.size).toBe(0);
    expect(row().body).toBe(lines('milk', 'EGGS', 'bread', 'jam'));
    // It waited with the version it was made on.
    expect(queued).toMatchObject({ op: 'update', baseVersion: 3 });
  });

  it('a real clash: one conflict copy with ours, and the other device\'s words stay', async () => {
    await start({ body: lines('milk', 'eggs', 'bread') });
    server.offline = true;
    await notesStore.updateNote(NOTE, { body: lines('milk', 'EGGS', 'bread') });

    elsewhere({ body: lines('milk', 'six eggs', 'bread') });
    await nextLoad();

    expect(server.doc.body).toBe(lines('milk', 'six eggs', 'bread'));
    expect(creates()).toHaveLength(1);
    expect(sealed(creates()[0])).toMatchObject({ title: 'Shopping (conflict copy)', body: lines('milk', 'EGGS', 'bread') });
    expect(queue.size).toBe(0);
  });

  it('a checklist: our tick and their new item', async () => {
    const items = [{ id: 'm', text: 'milk', checked: false }, { id: 'e', text: 'eggs', checked: false }];
    await start({ note_type: 'checklist', checklist_items: items, body: itemsToMarkdown(items) });
    server.offline = true;
    const ticked = [items[1], { ...items[0], checked: true }];
    await notesStore.updateNote(NOTE, { checklistItems: ticked, body: itemsToMarkdown(ticked) });

    const more = [...items, { id: 'j', text: 'jam', checked: false }];
    elsewhere({ checklist_items: more, body: itemsToMarkdown(more) });
    await nextLoad();

    const kept = server.doc.checklist_items as ChecklistItem[];
    expect(kept.map(i => `${i.text}${i.checked ? '✓' : ''}`)).toEqual(['eggs', 'milk✓', 'jam']);
    expect(creates()).toHaveLength(0);
  });

  it('two edits offline, the other device\'s, and one more after the page took it in: all kept', async () => {
    await start({ body: lines('a', 'b', 'c') });
    server.offline = true;
    await notesStore.updateNote(NOTE, { body: lines('A', 'b', 'c') });
    await notesStore.updateNote(NOTE, { isPinned: true });

    elsewhere({ body: lines('a', 'b', 'C') });
    // The page loads: its sync takes the server's note in (without our edits)
    // before the queue is sent, and something changes the card meanwhile.
    server.offline = false;
    await notesStore.sync();
    expect(row().body).toBe(lines('a', 'b', 'C'));
    expect(await notesStore.updateNote(NOTE, { labels: ['weekly'] })).toBe(true);
    await notesStore.flushPending();

    expect(server.doc).toMatchObject({ body: lines('A', 'b', 'C'), is_pinned: true, labels: ['weekly'] });
    expect(creates()).toHaveLength(0);
    expect(queue.size).toBe(0);
  });

  it('an entry an older page queued (no base): a copy when refused, never written over', async () => {
    await start({ body: lines('milk', 'eggs') });
    queue.set(NOTE, { id: NOTE, op: 'update', queuedAt: '2026-12-02T00:00:00Z', note: { ...card(server.doc), body: lines('milk', 'EGGS') } });

    elsewhere({ body: lines('milk', 'eggs', 'jam') });
    await nextLoad();

    expect(server.doc.body).toBe(lines('milk', 'eggs', 'jam'));
    expect(creates()).toHaveLength(1);
    expect(sealed(creates()[0]).body).toBe(lines('milk', 'EGGS'));
  });

  it('nothing changed elsewhere: sent as it is, on its own version', async () => {
    await start({ body: lines('milk') });
    server.offline = true;
    await notesStore.updateNote(NOTE, { body: lines('milk', 'eggs') });
    await nextLoad();
    expect(server.doc.body).toBe(lines('milk', 'eggs'));
    expect(puts().at(-1)!.body.expected_version).toBe(3);
    expect(creates()).toHaveLength(0);
  });
});

describe('replayOf: how a queued update goes again', () => {
  it('a board: on its version, never a merge here that could make a copy (its own path merges it)', async () => {
    await start({ body: '' });
    const { replayOf } = await import('./notes');
    const board = { ...card(server.doc), noteType: 'board', boardState: 'state' } as NoteItem;
    expect(replayOf({ id: NOTE, op: 'update', queuedAt: '', note: board, baseVersion: 3, base: board })).toEqual([3, undefined, 0, board]);
    // One queued with no base goes as it always has.
    expect(replayOf({ id: NOTE, op: 'update', queuedAt: '', note: board })).toEqual([undefined, undefined, 0, undefined]);
  });

  it('with a base: on its version, put together with a newer one', async () => {
    await start({ body: 'a' });
    const { replayOf } = await import('./notes');
    const base = card(server.doc);
    const [version, merge] = replayOf({ id: NOTE, op: 'update', queuedAt: '', note: { ...base, body: 'A' }, baseVersion: 3, base });
    expect(version).toBe(3);
    expect(merge!({ ...base, title: 'Renamed', version: 4 })).toMatchObject({ body: 'A', title: 'Renamed' });
  });

  it('an older page\'s entry: on its card\'s version, nothing put together', async () => {
    await start({ body: 'a' });
    const { replayOf } = await import('./notes');
    expect(replayOf({ id: NOTE, op: 'update', queuedAt: '', note: { ...card(server.doc), version: 7 } })).toEqual([7, undefined, 0, undefined]);
  });
});

describe('a board edited offline', () => {
  const START = newBoardState(['To do', 'Done']);
  const withCard = (state: Uint8Array, column: number, title: string) => {
    const doc = loadBoard(state);
    addCard(doc, readBoard(doc).columns[column].id, title);
    return encodeState(doc);
  };
  const cardsOf = (b64: unknown) => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, stateFromBase64(String(b64))!);
    return readBoard(doc).columns.map(c => c.cards.map(k => k.title));
  };

  it('renamed on another device meanwhile, which also added a card: the name stays theirs, both cards are there, no copy', async () => {
    await start({ note_type: 'board', title: 'Board', board_state: stateToBase64(START), body: '## To do\n\n## Done' });
    server.offline = true;
    // As the board's window saves: its board and text, on the version it came from.
    expect(await notesStore.updateNote(NOTE, { boardState: stateToBase64(withCard(START, 0, 'mine')), body: '## To do\n- mine\n\n## Done' }, false, 3)).toBe(false);

    elsewhere({ title: 'Renamed', board_state: stateToBase64(withCard(START, 1, 'theirs')), body: '## To do\n\n## Done\n- theirs' });
    await nextLoad();

    expect(server.doc.title).toBe('Renamed');
    expect(cardsOf(server.doc.board_state)).toEqual([['mine'], ['theirs']]);
    expect(server.doc.body).toBe('## To do\n- mine\n\n## Done\n- theirs');
    expect(creates()).toHaveLength(0);
    expect(queue.size).toBe(0);
  });
});
