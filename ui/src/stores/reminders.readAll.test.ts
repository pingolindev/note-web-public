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
 * remindersStore.readAll: the reminders "Save my notes" puts in the file
 * (lib/saveMyNotes.ts). Read and not adopted: the store's list stays as it
 * was and nothing is set to fire on a screen where the child may only read.
 */
const apiRequest = vi.fn();
vi.mock('../lib/apiClient', () => ({ apiRequest: (...a: unknown[]) => apiRequest(...a) }));

let remindersStore: typeof import('./reminders').remindersStore;

const server = (id: string, over: Record<string, unknown> = {}) => ({
  id, item_id: `note-${id}`, user_id: 'me', trigger_at: new Date(Date.now() + 60_000).toISOString(),
  repeat_rule: null, encrypted_details: null, details_nonce: null, fired: false, dismissed: false,
  created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', ...over,
});

beforeEach(async () => {
  apiRequest.mockReset();
  vi.resetModules();
  ({ remindersStore } = await import('./reminders'));
});
afterEach(() => vi.restoreAllMocks());

describe('the reminders "Save my notes" saves', () => {
  it('are every reminder on the server, with nothing adopted or set to fire', async () => {
    apiRequest.mockResolvedValue({ success: true, data: [server('r1'), server('r2', { dismissed: true, repeat_rule: 'daily' })] });
    const timers = vi.spyOn(globalThis, 'setTimeout');
    const read = await remindersStore.readAll();
    expect(read?.map(r => [r.id, r.itemId, r.repeatRule, r.dismissed])).toEqual([
      ['r1', 'note-r1', null, false],
      ['r2', 'note-r2', 'daily', true],
    ]);
    expect(apiRequest).toHaveBeenCalledWith('/api/v1/reminders');
    expect(remindersStore.reminders()).toEqual([]);
    expect(remindersStore.loaded()).toBe(false);
    expect(timers).not.toHaveBeenCalled();
  });

  it('are none on a free account (402), and null when the server could not be read', async () => {
    apiRequest.mockResolvedValueOnce({ success: false, status: 402 });
    expect(await remindersStore.readAll()).toEqual([]);
    apiRequest.mockResolvedValueOnce({ success: false, status: 503 });
    expect(await remindersStore.readAll()).toBeNull();
  });
});
