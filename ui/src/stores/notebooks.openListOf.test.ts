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

/**
 * notebooksStore.openListOf: the notebook list "Save my notes" puts in the file
 * (notesStore.readOwnNotes), opened and not adopted. The waiting screen may
 * only read, so nothing in the store changes and nothing reaches the server.
 *
 * Keys here are words, as in notebooks.afterReset.test.ts: "cur:" opens with
 * this identity's vault key, "old:" only with one recovered from before a
 * reset, anything else with none.
 */
vi.mock('../lib/crypto', () => ({
  isCryptoReady: () => true,
  encryptNote: (p: string) => ({ ciphertext: `cur:${p}`, nonce: 'n' }),
  decryptNote: (d: { ciphertext: string }) => {
    if (!d.ciphertext.startsWith('cur:')) throw new Error('wrong key');
    return d.ciphertext.slice(4);
  },
  decryptNoteWithRecoveredVault: (d: { ciphertext: string }) => d.ciphertext.startsWith('old:') ? d.ciphertext.slice(4) : null,
  vaultKeyThatOpens: () => null,
  unwrapContentKeyWithVault: () => null,
  generateContentKey: () => new Uint8Array(32).fill(7),
  wrapContentKeyWithVault: () => ({ wrappedKey: 'cur-new', nonce: 'cur-new-n' }),
  encryptWithContentKey: (p: string) => ({ ciphertext: `ck:${p}`, nonce: 'n' }),
  decryptWithContentKey: () => null,
}));

const apiRequest = vi.fn(async () => ({ success: false, status: 500 }));
vi.mock('../lib/apiClient', () => ({ apiRequest: (...a: unknown[]) => apiRequest(...(a as [])) }));

let notebooksStore: typeof import('./notebooks').notebooksStore;

const list = (content: string, over: Record<string, unknown> = {}) => ({
  item_type: 10, encrypted_content: content, content_nonce: 'n', deleted: false, updated_at: '2026-11-01T00:00:00Z', ...over,
});
const META = {
  notebooks: [{ id: 'nb-1', name: 'School' }, { id: 'nb-2', name: 'Drawings' }],
  labelColors: { art: '#ff0000' },
  editorModes: { 'note-1': 'markdown', 'note-2': 'not a mode' },
  notebookShares: {
    'nb-1': [{ email: 'friend@example.test', permission: 'view', publicKey: 'k', userId: 'u' }],
    'nb-2': 'not a list',
  },
  acceptedNotebooks: ['someone-elses'],
};

beforeEach(async () => {
  vi.clearAllMocks();
  vi.resetModules();
  ({ notebooksStore } = await import('./notebooks'));
});

describe('the list "Save my notes" saves', () => {
  it('is what the newest list row says, and the store adopts none of it', () => {
    const older = list(`cur:${JSON.stringify({ notebooks: [{ id: 'nb-0', name: 'Old' }] })}`, { updated_at: '2026-10-01T00:00:00Z' });
    const newest = list(`cur:${JSON.stringify(META)}`);
    const note = { ...list('cur:{}'), item_type: 1 };
    expect(notebooksStore.openListOf([newest, older, note])).toEqual({
      notebooks: [{ id: 'nb-1', name: 'School' }, { id: 'nb-2', name: 'Drawings' }],
      labelColors: { art: '#ff0000' },
      // Only known modes, as the store keeps them.
      editorModes: { 'note-1': 'markdown' },
      // Only lists of people; the export strips them to email and permission.
      notebookShares: { 'nb-1': [{ email: 'friend@example.test', permission: 'view', publicKey: 'k', userId: 'u' }] },
    });
    expect(notebooksStore.notebooks()).toEqual([]);
    expect(notebooksStore.labelColors()).toEqual({});
    expect(notebooksStore.notebookShares()).toEqual({});
    expect(notebooksStore.editorModes()).toEqual({});
    expect(apiRequest).not.toHaveBeenCalled();
  });

  it('opens a list from before a password reset with an identity recovered since, as a sync does', () => {
    expect(notebooksStore.openListOf([list(`old:${JSON.stringify({ notebooks: [{ id: 'nb-9', name: 'Before' }] })}`)])?.notebooks)
      .toEqual([{ id: 'nb-9', name: 'Before' }]);
  });

  it('is null when there is no list, only a deleted one, or none that opens here', () => {
    expect(notebooksStore.openListOf([])).toBeNull();
    expect(notebooksStore.openListOf([list(`cur:${JSON.stringify(META)}`, { deleted: true })])).toBeNull();
    expect(notebooksStore.openListOf([list('stranger:{"notebooks":[]}')])).toBeNull();
    expect(apiRequest).not.toHaveBeenCalled();
  });

  it('a list with nothing usable in it is an empty list, not a failure', () => {
    expect(notebooksStore.openListOf([list(`cur:${JSON.stringify({ notebooks: 'x', labelColors: 3 })}`)])).toEqual({
      notebooks: [], labelColors: {}, editorModes: {}, notebookShares: {},
    });
  });
});
