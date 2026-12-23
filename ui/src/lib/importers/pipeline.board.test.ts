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

import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * An imported board (a Trello board, a backup's board) is written as every
 * board is: its state, and its text's hash beside it (lib/board/bodyHash), so a
 * page from before boards that edits the text is noticed. And a parser's lines
 * about what did not come over reach the page's summary.
 */

const apiRequest = vi.fn();
vi.mock('../apiClient', () => ({ apiRequest: (...a: unknown[]) => apiRequest(...a) }));
vi.mock('../crypto', () => ({
  isCryptoReady: () => true,
  generateContentKey: () => new Uint8Array(32).fill(7),
  wrapContentKeyWithVault: () => ({ wrappedKey: 'w', nonce: 'wn' }),
  encryptWithContentKey: (plaintext: string) => ({ ciphertext: plaintext, nonce: 'n' }),
}));
vi.mock('../../stores/notes', () => ({ notesStore: { sync: async () => {} } }));

const { ingestProgress } = await import('./pipeline');
const { boardBodyHash, editedElsewhere } = await import('../board/bodyHash');
type ImportState = import('./types').ImportState;
type ImportedNote = import('./types').ImportedNote;

const board: ImportedNote = {
  title: 'Launch plan', body: '## To do\n- First', noteType: 'board', checklistItems: null, boardState: 'AAEC',
  labels: [], color: null, isPinned: false, isArchived: false, createdAt: null, updatedAt: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  apiRequest.mockImplementation(async (url: string, opts?: { method?: string; body?: { id: string } }) =>
    opts?.method === 'POST' && url === '/api/v1/items'
      ? { success: true, data: { id: opts.body!.id, version: 1 } }
      : { success: false, status: 404 });
});

describe('an imported board', () => {
  it('is written with its state and its text\'s hash, as every board is', async () => {
    await ingestProgress((async function* () {
      yield { kind: 'note' as const, note: board };
      yield { kind: 'done' as const, total: 1 };
    })(), () => {});
    const [, opts] = apiRequest.mock.calls.find(c => c[0] === '/api/v1/items')!;
    const content = JSON.parse(opts.body.encrypted_content);
    expect(content).toMatchObject({ note_type: 'board', board_state: 'AAEC', body: board.body });
    expect(content.board_body_hash).toBe(boardBodyHash(board.body));
    expect(editedElsewhere({ noteType: 'board', boardState: content.board_state, boardBodyHash: content.board_body_hash, body: content.body })).toBe(false);
  });

  it('the parser\'s lines about what did not come over reach the summary, in order', async () => {
    let done: Extract<ImportState, { kind: 'complete' }> | null = null;
    await ingestProgress((async function* () {
      yield { kind: 'note' as const, note: board };
      yield { kind: 'notice' as const, line: 'one' };
      yield { kind: 'notice' as const, line: 'two' };
      yield { kind: 'done' as const, total: 1 };
    })(), s => { if (s.kind === 'complete') done = s; });
    expect(done).toMatchObject({ kind: 'complete', count: 1, notices: ['one', 'two'] });
  });

  it('a run with nothing to say has no lines', async () => {
    let done: Extract<ImportState, { kind: 'complete' }> | null = null;
    await ingestProgress((async function* () {
      yield { kind: 'note' as const, note: { ...board, noteType: 'text', boardState: undefined } };
      yield { kind: 'done' as const, total: 1 };
    })(), s => { if (s.kind === 'complete') done = s; });
    expect(done!.notices).toBeUndefined();
    const [, opts] = apiRequest.mock.calls.find(c => c[0] === '/api/v1/items')!;
    expect(JSON.parse(opts.body.encrypted_content).board_body_hash).toBeUndefined();
  });
});
