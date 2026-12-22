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
import { addCard, encodeState, loadBoard, newBoardState, readBoard } from '../lib/board/model';
import { stateFromBase64, stateToBase64 } from '../lib/board/session';
import { boardBodyHash } from '../lib/board/bodyHash';

const { ME } = vi.hoisted(() => ({ ME: '0e0e0e0e-0000-4000-8000-00000000000e' }));

/**
 * A board's save merges; it never forks a conflict copy (lib/board/merge).
 *
 * A board is one Yjs document kept in the note (`board_state`). Two devices
 * that change it meanwhile have two states of one document, and the union of
 * the two is the board with both changes. So:
 *   - a save carries whatever the store's row holds of the board as well (a
 *     sync may have brought another device's save in while the board was
 *     open), and
 *   - a save the server refuses as stale (409) takes the server's board in and
 *     goes again,
 * and the note's text is written again from the result each time.
 */

const apiRequest = vi.fn();
vi.mock('../lib/apiClient', () => ({ apiRequest: (...a: unknown[]) => apiRequest(...a) }));

// Ciphertext IS the plaintext in this file: encrypt returns the JSON, decrypt
// returns the ciphertext. The store's crypto is not what is under test.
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
const applyLocalEdit = vi.fn();
vi.mock('./sharesInbox', () => ({
  sharesInboxStore: {
    getByItemId: (id: string) => inboxEntry(id),
    load: async () => true,
    sharedNotebooks: () => [], listedNotebookIds: () => new Set<string>(), cannotAsk: () => {},
    applyLocalEdit: (...a: unknown[]) => applyLocalEdit(...a),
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

type Call = { url: string; method: string; body?: any };
const calls: Call[] = [];

/** The board both devices started from, and a device's copy of it with one card added. */
const START = newBoardState(['To do', 'Done']);
function withCard(state: Uint8Array, column: number, title: string): Uint8Array {
  const doc = loadBoard(state);
  addCard(doc, readBoard(doc).columns[column].id, title);
  return encodeState(doc);
}
const cardsOf = (b64: string) => {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, stateFromBase64(b64)!);
  return readBoard(doc).columns.map(c => c.cards.map(k => k.title));
};

let serverState = stateToBase64(START);
function serverRow(over: Record<string, unknown> = {}) {
  return {
    id: NOTE, user_id: ME, item_type: 1,
    encrypted_content: JSON.stringify({ title: 'Board', body: 'server body', note_type: 'board', board_state: serverState }),
    content_nonce: 'n', version: 7,
    created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-06T00:00:00Z',
    deleted: false, circle_id: null, content_size: 1,
    wrapped_content_key: 'wrap', wrapped_content_key_nonce: 'wrapn',
    shared_by_me: false, shared_with_count: 0, content_key_generation: 1,
    ...over,
  };
}

let notesStore: typeof import('./notes').notesStore;

function board(over: Record<string, unknown> = {}) {
  return {
    id: NOTE, title: 'Board', body: '## To do\n\n## Done', noteType: 'board', color: null,
    isPinned: false, isArchived: false, labels: [], sortOrder: 0, editMode: 'rich',
    notebookId: null, hasAttachments: false, version: 3, boardState: stateToBase64(START),
    createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-02T00:00:00Z', deleted: false,
    wrappedContentKey: 'wrap', wrappedContentKeyNonce: 'wrapn',
    ...over,
  };
}

beforeEach(async () => {
  vi.clearAllMocks();
  vi.resetModules();
  calls.length = 0;
  cached.length = 0;
  serverState = stateToBase64(START);
  inboxEntry.mockReturnValue(undefined);
  cached.push(board());
  ({ notesStore } = await import('./notes'));
  await notesStore.hydrateFromCache();
});

function route(handler: (c: Call) => unknown) {
  apiRequest.mockImplementation(async (url: string, opts?: { method?: string; body?: unknown }) => {
    const c = { url, method: opts?.method ?? 'GET', body: opts?.body };
    calls.push(c);
    return handler(c);
  });
}

const puts = () => calls.filter(c => c.method === 'PUT' && c.url === `/api/v1/items/${NOTE}`);
const creates = () => calls.filter(c => c.method === 'POST' && c.url === '/api/v1/items');
const sent = (c: Call) => JSON.parse(c.body.encrypted_content);

/** A server at `version` that takes a PUT only on the version it has, and keeps what it is sent. */
function server(version: number) {
  route(c => {
    if (c.method === 'PUT' && c.url === `/api/v1/items/${NOTE}`) {
      if (c.body.expected_version !== version) return { success: false, status: 409, error_code: 'item_version_conflict', error: 'conflict' };
      version += 1;
      serverState = sent(c).board_state;
      return { success: true, data: serverRow({ version, encrypted_content: c.body.encrypted_content }) };
    }
    if (c.method === 'GET' && c.url === `/api/v1/items/${NOTE}`) return { success: true, data: serverRow({ version }) };
    if (c.method === 'POST' && c.url === '/api/v1/items') return { success: true, data: serverRow({ id: c.body.id, version: 1 }) };
    if (c.url.startsWith('/api/v1/sync/pull')) return { success: true, data: { items: [], cursor: null, cursor_id: null, has_more: false } };
    return { success: true, data: [] };
  });
}

describe('a board saved on a stale version', () => {
  it('takes the server\'s board in and saves both, with no conflict copy', async () => {
    serverState = stateToBase64(withCard(START, 1, 'from the other device'));
    server(7);
    const mine = stateToBase64(withCard(START, 0, 'from this device'));
    expect(await notesStore.updateNote(NOTE, { boardState: mine, body: 'stale text' }, false, 3)).toBe(true);
    expect(creates()).toHaveLength(0);
    expect(puts().map(p => p.body.expected_version)).toEqual([3, 7]);
    const last = sent(puts()[1]);
    expect(cardsOf(last.board_state)).toEqual([['from this device'], ['from the other device']]);
    // The text is written again from the merged board.
    expect(last.body).toBe('## To do\n- from this device\n\n## Done\n- from the other device');
    expect(last.note_type).toBe('board');
    const row = notesStore.notes().find(n => n.id === NOTE)!;
    expect(row.version).toBe(8);
    expect(cardsOf(row.boardState!)).toEqual([['from this device'], ['from the other device']]);
  });

  it('a board shared with us merges too, and never becomes an owned copy', async () => {
    cached.length = 0;
    vi.resetModules();
    ({ notesStore } = await import('./notes'));
    await notesStore.hydrateFromCache();
    const shared = board({ version: 5, openedVia: 'share', foreignOwner: true });
    inboxEntry.mockReturnValue({ note: shared, contentKey: new Uint8Array(32).fill(2) });
    serverState = stateToBase64(withCard(START, 1, 'the owner\'s card'));
    let version = 9;
    route(c => {
      if (c.method === 'PUT') {
        if (c.body.expected_version !== version) return { success: false, status: 409, error: 'conflict' };
        version += 1;
        return { success: true, data: serverRow({ version, user_id: 'owner' }) };
      }
      if (c.method === 'GET' && c.url === `/api/v1/items/${NOTE}`) return { success: true, data: serverRow({ version, user_id: 'owner' }) };
      if (c.method === 'POST') return { success: true, data: serverRow({ id: c.body.id, version: 1 }) };
      if (c.url.startsWith('/api/v1/sync/pull')) return { success: true, data: { items: [], cursor: null, cursor_id: null, has_more: false } };
      return { success: true, data: [] };
    });
    // The inbox copy follows the server's row once it is read.
    applyLocalEdit.mockImplementation((_id: string, note: any) => inboxEntry.mockReturnValue({
      note: { ...note, openedVia: 'share' }, contentKey: new Uint8Array(32).fill(2),
    }));
    const mine = stateToBase64(withCard(START, 0, 'my card'));
    expect(await notesStore.updateNote(NOTE, { boardState: mine }, false, 5)).toBe(true);
    expect(creates()).toHaveLength(0);
    expect(cardsOf(sent(puts().at(-1)!).board_state)).toEqual([['my card'], ['the owner\'s card']]);
  });

  it('a board deleted on the server meanwhile is kept as a copy, with its board', async () => {
    route(c => {
      if (c.method === 'PUT') return { success: false, status: 409, error: 'conflict' };
      if (c.method === 'GET' && c.url === `/api/v1/items/${NOTE}`) return { success: true, data: serverRow({ deleted: true }) };
      if (c.method === 'POST' && c.url === '/api/v1/items') return { success: true, data: serverRow({ id: c.body.id, version: 1 }) };
      if (c.url.startsWith('/api/v1/sync/pull')) return { success: true, data: { items: [], cursor: null, cursor_id: null, has_more: false } };
      return { success: true, data: [] };
    });
    const mine = stateToBase64(withCard(START, 0, 'kept'));
    expect(await notesStore.updateNote(NOTE, { boardState: mine }, false, 3)).toBe(true);
    expect(creates()).toHaveLength(1);
    const copy = JSON.parse(creates()[0].body.encrypted_content);
    expect(copy.note_type).toBe('board');
    expect(cardsOf(copy.board_state)).toEqual([['kept'], []]);
  });
});

describe('a write that carries none of the board', () => {
  /**
   * A pin, archive, colour or cover written to
   * a board takes the server's row in after a 409, and goes again. The board
   * save still waiting in the queue (refused by a server that was down) is
   * in the row only: taken over by the server's, it would be gone everywhere.
   */
  it('a pin refused as stale keeps a board save still waiting, and merges it with the server\'s', async () => {
    let version = 3;
    let down = true;
    route(c => {
      if (c.method === 'PUT' && c.url === `/api/v1/items/${NOTE}`) {
        if (down) return { success: false, status: 503, error: 'unavailable' };
        if (c.body.expected_version !== version) return { success: false, status: 409, error_code: 'item_version_conflict', error: 'conflict' };
        version += 1;
        serverState = sent(c).board_state;
        return { success: true, data: serverRow({ version, encrypted_content: c.body.encrypted_content }) };
      }
      if (c.method === 'GET' && c.url === `/api/v1/items/${NOTE}`) return { success: true, data: serverRow({ version }) };
      if (c.method === 'POST' && c.url === '/api/v1/items') return { success: true, data: serverRow({ id: c.body.id, version: 1 }) };
      if (c.url.startsWith('/api/v1/sync/pull')) return { success: true, data: { items: [], cursor: null, cursor_id: null, has_more: false } };
      return { success: true, data: [] };
    });
    const mine = stateToBase64(withCard(START, 0, 'typed while the server was down'));
    await notesStore.updateNote(NOTE, { boardState: mine }, false, 3);
    // Another device saved meanwhile: the server is at 7, with its card.
    serverState = stateToBase64(withCard(START, 1, 'other device'));
    version = 7;
    down = false;
    expect(await notesStore.updateNote(NOTE, { isPinned: true })).toBe(true);
    const both = [['typed while the server was down'], ['other device']];
    const last = sent(puts().at(-1)!);
    expect(cardsOf(last.board_state)).toEqual(both);
    expect(last.is_pinned).toBe(true);
    expect(creates()).toHaveLength(0);
    expect(cardsOf(notesStore.notes().find(n => n.id === NOTE)!.boardState!)).toEqual(both);
  });

  it('a board shared with us keeps its waiting save the same way', async () => {
    cached.length = 0;
    vi.resetModules();
    ({ notesStore } = await import('./notes'));
    await notesStore.hydrateFromCache();
    let row = board({ version: 5, openedVia: 'share', foreignOwner: true });
    inboxEntry.mockImplementation(() => ({ note: row, contentKey: new Uint8Array(32).fill(2) }));
    applyLocalEdit.mockImplementation((_id: string, note: any) => { row = { ...note, openedVia: 'share', foreignOwner: true }; });
    let version = 5;
    let down = true;
    route(c => {
      if (c.method === 'PUT') {
        if (down) return { success: false, status: 503, error: 'unavailable' };
        if (c.body.expected_version !== version) return { success: false, status: 409, error: 'conflict' };
        version += 1;
        serverState = sent(c).board_state;
        return { success: true, data: serverRow({ version, user_id: 'owner', encrypted_content: c.body.encrypted_content }) };
      }
      if (c.method === 'GET' && c.url === `/api/v1/items/${NOTE}`) return { success: true, data: serverRow({ version, user_id: 'owner' }) };
      if (c.method === 'POST') return { success: true, data: serverRow({ id: c.body.id, version: 1 }) };
      if (c.url.startsWith('/api/v1/sync/pull')) return { success: true, data: { items: [], cursor: null, cursor_id: null, has_more: false } };
      return { success: true, data: [] };
    });
    await notesStore.updateNote(NOTE, { boardState: stateToBase64(withCard(START, 0, 'mine, waiting')) }, false, 5);
    serverState = stateToBase64(withCard(START, 1, 'the owner\'s'));
    version = 9;
    down = false;
    expect(await notesStore.updateNote(NOTE, { color: 'blue' })).toBe(true);
    expect(creates()).toHaveLength(0);
    expect(cardsOf(sent(puts().at(-1)!).board_state)).toEqual([['mine, waiting'], ['the owner\'s']]);
  });
});

describe('a board\'s text edited in an older page', () => {
  it('a save writes the text\'s hash beside the board', async () => {
    server(3);
    const mine = stateToBase64(withCard(START, 0, 'card'));
    expect(await notesStore.updateNote(NOTE, { boardState: mine, body: '## To do\n- card\n\n## Done' })).toBe(true);
    const doc = sent(puts()[0]);
    expect(doc.board_body_hash).toBe(boardBodyHash(doc.body));
    expect(creates()).toHaveLength(0);
  });

  it('the next write keeps that text as a note of its own, once, and the board wins', async () => {
    // An older page edited the board as text: the body changed, the state and the hash came along as they were.
    cached[0] = board({ body: 'typed in an older page', boardBodyHash: boardBodyHash('## To do\n\n## Done') });
    vi.resetModules();
    ({ notesStore } = await import('./notes'));
    await notesStore.hydrateFromCache();
    server(3);
    const mine = stateToBase64(withCard(START, 0, 'card'));
    expect(await notesStore.updateNote(NOTE, { boardState: mine, body: '## To do\n- card\n\n## Done' })).toBe(true);
    expect(creates()).toHaveLength(1);
    const kept = JSON.parse(creates()[0].body.encrypted_content);
    expect(kept.body).toBe('typed in an older page');
    expect(kept.title).toBe('Text edited in an older app');
    expect(kept.note_type).toBe('text');
    expect('board_state' in kept).toBe(false);
    const doc = sent(puts().at(-1)!);
    expect(doc.body).toBe('## To do\n- card\n\n## Done');
    expect(doc.board_body_hash).toBe(boardBodyHash(doc.body));
    // Kept once: a second write finds the board's own text again.
    expect(await notesStore.updateNote(NOTE, { isPinned: true })).toBe(true);
    expect(creates()).toHaveLength(1);
  });

  it('a pin is enough: the text is kept, and the board\'s own text goes back', async () => {
    cached[0] = board({ body: 'typed in an older page', boardBodyHash: boardBodyHash('## To do\n\n## Done') });
    vi.resetModules();
    ({ notesStore } = await import('./notes'));
    await notesStore.hydrateFromCache();
    server(3);
    expect(await notesStore.updateNote(NOTE, { isPinned: true })).toBe(true);
    expect(creates()).toHaveLength(1);
    const doc = sent(puts().at(-1)!);
    expect(doc.body).toBe('## To do\n\n## Done');
    expect(doc.board_body_hash).toBe(boardBodyHash(doc.body));
    expect(notesStore.notes().find(n => n.id === NOTE)!.body).toBe('## To do\n\n## Done');
  });
});

describe('a board save', () => {
  it('carries what the store\'s row already holds of the board (a newer save a sync brought in)', async () => {
    // The row moved on while the board was open here: a sync brought another device's card.
    cached[0] = board({ version: 4, boardState: stateToBase64(withCard(START, 1, 'synced in')) });
    vi.resetModules();
    ({ notesStore } = await import('./notes'));
    await notesStore.hydrateFromCache();
    server(4);
    const mine = stateToBase64(withCard(START, 0, 'typed here'));
    expect(await notesStore.updateNote(NOTE, { boardState: mine }, false, 4)).toBe(true);
    expect(puts()).toHaveLength(1);
    expect(cardsOf(sent(puts()[0]).board_state)).toEqual([['typed here'], ['synced in']]);
  });

  it('a pin keeps the board as it is', async () => {
    server(3);
    expect(await notesStore.updateNote(NOTE, { isPinned: true })).toBe(true);
    const doc = sent(puts()[0]);
    expect(doc.board_state).toBe(stateToBase64(START));
    expect(doc.is_pinned).toBe(true);
  });

  it('a board is created with its state, and read back with it', async () => {
    server(3);
    const state = stateToBase64(withCard(START, 0, 'first card'));
    const r = await notesStore.createNote({ title: 'New', body: '## To do\n- first card\n\n## Done', noteType: 'board', boardState: state });
    expect(r.note?.boardState).toBe(state);
    expect(r.note?.noteType).toBe('board');
    const post = JSON.parse(creates()[0].body.encrypted_content);
    expect(post.board_state).toBe(state);
    expect(post.note_type).toBe('board');
  });

  it('a text note carries no board key at all', async () => {
    cached[0] = board({ noteType: 'text', boardState: undefined, body: 'plain' });
    vi.resetModules();
    ({ notesStore } = await import('./notes'));
    await notesStore.hydrateFromCache();
    server(3);
    expect(await notesStore.updateNote(NOTE, { body: 'plain, edited' })).toBe(true);
    expect('board_state' in sent(puts()[0])).toBe(false);
  });
});
