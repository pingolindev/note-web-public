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
 * A reminder moved takes the old one's place in one step (`replaces`): the
 * server deletes the old one with the create, so on the free plan a move is
 * never one reminder more, and a refusal leaves the old one set. A server from
 * before `replaces` answers without `replaced`: the old one is deleted after,
 * as the bell always did.
 */
const apiRequest = vi.fn();
vi.mock('../lib/apiClient', () => ({ apiRequest: (...a: unknown[]) => apiRequest(...a) }));

let remindersStore: typeof import('./reminders').remindersStore;

const later = new Date(Date.now() + 3_600_000);
const server = (id: string, over: Record<string, unknown> = {}) => ({
  id, item_id: 'note-1', user_id: 'me', trigger_at: later.toISOString(),
  repeat_rule: null, encrypted_details: null, details_nonce: null, fired: false, dismissed: false,
  created_at: '2026-12-21T00:00:00Z', updated_at: '2026-12-21T00:00:00Z', ...over,
});

beforeEach(async () => {
  apiRequest.mockReset();
  vi.resetModules();
  ({ remindersStore } = await import('./reminders'));
  remindersStore.take([{
    id: 'old', itemId: 'note-1', triggerAt: later.toISOString(), repeatRule: null, fired: false, dismissed: false,
    createdAt: '', updatedAt: '',
  }]);
});
afterEach(() => { remindersStore.clearAllTimers(); vi.restoreAllMocks(); });

describe("moving a note's reminder", () => {
  it('asks the server to replace the old one, and deletes nothing itself', async () => {
    apiRequest.mockResolvedValueOnce({ success: true, data: { ...server('new'), replaced: true } });
    const made = await remindersStore.create('note-1', later, () => {}, { replaces: 'old' });
    expect(made && 'id' in made && made.id).toBe('new');
    expect(apiRequest).toHaveBeenCalledTimes(1);
    expect(apiRequest.mock.calls[0][1].body).toMatchObject({ item_id: 'note-1', replaces: 'old' });
    expect(remindersStore.reminders().map(r => r.id)).toEqual(['new']);
  });

  it('refused (402), keeps the old one, and says why', async () => {
    apiRequest.mockResolvedValueOnce({
      success: false, status: 402, error: 'x', error_code: 'quota_active_reminders_exceeded', quota: { limit: 10, current: 10 },
    });
    const made = await remindersStore.create('note-1', later, () => {}, { replaces: 'old' });
    expect(made).toMatchObject({ status: 402, error_code: 'quota_active_reminders_exceeded', quota: { limit: 10 } });
    expect(apiRequest).toHaveBeenCalledTimes(1);
    expect(remindersStore.reminders().map(r => r.id)).toEqual(['old']);
  });

  it('on a server from before `replaces`, deletes the old one after, as before', async () => {
    apiRequest
      .mockResolvedValueOnce({ success: true, data: server('new') })
      .mockResolvedValueOnce({ success: true, data: null });
    await remindersStore.create('note-1', later, () => {}, { replaces: 'old' });
    expect(apiRequest).toHaveBeenCalledTimes(2);
    expect(apiRequest.mock.calls[1]).toEqual(['/api/v1/reminders/old', { method: 'DELETE' }]);
    expect(remindersStore.reminders().map(r => r.id)).toEqual(['new']);
  });

  it("a card's: the server says whether it replaced the old one", async () => {
    apiRequest.mockResolvedValueOnce({
      success: true, data: { ...server('card-new', { encrypted_details: 'AQ==', details_nonce: 'Ag==' }), replaced: false },
    });
    const made = await remindersStore.createForCard('note-1', later, { ciphertext: 'AQ==', nonce: 'Ag==' }, () => {}, { replaces: 'old' });
    expect(made).toMatchObject({ id: 'card-new', forCard: true, replaced: false });
    expect(apiRequest.mock.calls[0][1].body).toMatchObject({ replaces: 'old', encrypted_details: 'AQ==' });
    // Not replaced: the caller decides (a conflict copy names the original's, which stays).
    expect(remindersStore.reminders().map(r => r.id).sort()).toEqual(['card-new', 'old']);
  });
});
