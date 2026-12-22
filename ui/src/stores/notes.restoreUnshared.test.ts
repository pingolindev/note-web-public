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

import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { translate } from '../lib/i18n/translate';

const { ME } = vi.hoisted(() => ({ ME: '0e0e0e0e-0000-4000-8000-00000000000e' }));

/**
 * On the free plan, a note restored from the trash when that would make one
 * shared note too many comes back without its people (the
 * server's `restore_within_limits`): trashing a shared note,
 * sharing another and restoring the first would otherwise make four. The page
 * says so once, and re-keys the note, as after any removal.
 */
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
  decryptNote: (d: { ciphertext: string }) => d.ciphertext,
  getPinnedUserKeys: () => null,
}));
vi.mock('../lib/previousIdentities', () => ({ ensurePreviousIdentities: async () => 0 }));

const rotateContentKey = vi.fn();
vi.mock('../lib/shareUtils', () => ({
  shareNoteWithRecipientResult: vi.fn(async () => ({ ok: true })),
  unshareNoteWithRecipient: vi.fn(async () => true),
  rotateContentKey: (...a: unknown[]) => rotateContentKey(...a),
}));
vi.mock('./sharesInbox', () => ({
  sharesInboxStore: {
    getByItemId: () => undefined,
    load: async () => true,
    sharedNotebooks: () => [],
    applyLocalEdit: () => {},
  },
}));
vi.mock('./auth', () => ({
  authStore: { user: () => ({ id: ME, email: 'me@example.test' }) },
  getCachedOwner: () => ME,
}));
vi.mock('./reminders', () => ({ remindersStore: { reminders: () => [] } }));
vi.mock('../lib/noteDb', () => ({
  loadNotes: async () => [],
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

const NOTE = '22222222-2222-4222-8222-222222222222';

let notesStore: typeof import('./notes').notesStore;
beforeEach(async () => {
  vi.clearAllMocks();
  vi.resetModules();
  rotateContentKey.mockResolvedValue({ rotated: true, remainingCount: 0, reWrapFailures: [], revokedShareLink: false });
  ({ notesStore } = await import('./notes'));
});

describe('a note restored from the trash', () => {
  it('past the free plan\'s shared notes: back without its people, said once, and re-keyed', async () => {
    apiRequest.mockResolvedValueOnce({ success: true, data: { unshared: 2, max_shared_items: 3 } });
    expect(await notesStore.restoreNote(NOTE)).toBe(true);
    expect(apiRequest).toHaveBeenCalledWith(`/api/v1/items/${NOTE}/restore`, { method: 'POST' });
    expect(notesStore.restoredUnshared()).toBe(3);
    expect(rotateContentKey).toHaveBeenCalledWith(NOTE, []);
    expect(translate('en', 'notes.restoredNotShared', { max: 3 }))
      .toBe('Restored, but no longer shared: you can share up to 3 notes on the free plan.');
    notesStore.dismissRestoredUnshared();
    expect(notesStore.restoredUnshared()).toBeNull();
  });

  it('with room, or on Premium: as it was, nothing said or re-keyed', async () => {
    apiRequest.mockResolvedValueOnce({ success: true, data: { unshared: 0, max_shared_items: 3 } });
    expect(await notesStore.restoreNote(NOTE)).toBe(true);
    apiRequest.mockResolvedValueOnce({ success: true, data: { unshared: 0, max_shared_items: -1 } });
    expect(await notesStore.restoreNote(NOTE)).toBe(true);
    // A server from before the free plan answers 204, with nothing to read.
    apiRequest.mockResolvedValueOnce({ success: true, data: null });
    expect(await notesStore.restoreNote(NOTE)).toBe(true);
    expect(notesStore.restoredUnshared()).toBeNull();
    expect(rotateContentKey).not.toHaveBeenCalled();
  });

  it('is what the notes view shows, once, with a way to dismiss it', () => {
    const view = readFileSync(new URL('../pages/NotesView.tsx', import.meta.url), 'utf8');
    expect(view).toContain('<Show when={notesStore.restoredUnshared()}>');
    expect(view).toContain("t('notes.restoredNotShared', { max: max() })");
    expect(view).toContain('onClick={() => notesStore.dismissRestoredUnshared()}');
  });
});
