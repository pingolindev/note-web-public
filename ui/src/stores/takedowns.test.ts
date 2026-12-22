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
 * The account's own items a copyright takedown holds (GET /api/v1/shares/taken-down): read for the account that
 * asked, ignored for any other, and a failed read keeps what was known.
 */

const apiRequest = vi.fn();
vi.mock('../lib/apiClient', () => ({ apiRequest: (...a: unknown[]) => apiRequest(...a) }));
let me: string | null = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
vi.mock('./auth', () => ({ authStore: { user: () => (me ? { id: me } : null) } }));

const { heldIds, takedownsStore } = await import('./takedowns');

const NOTE = '11111111-1111-4111-8111-111111111111';
const BOOK = '22222222-2222-4222-8222-222222222222';

beforeEach(() => {
  apiRequest.mockReset();
  me = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  takedownsStore.setForTests(null, []);
});

describe('what a takedown holds', () => {
  it('is read from the server, ids only', async () => {
    apiRequest.mockResolvedValueOnce({
      success: true,
      data: [{ item_id: NOTE, item_type: 1, since: '2026-12-14T10:00:00Z' }, { item_id: BOOK, item_type: 2 }, { nothing: 1 }],
    });
    await takedownsStore.load();
    expect(apiRequest).toHaveBeenCalledWith('/api/v1/shares/taken-down');
    expect(takedownsStore.isHeld(NOTE)).toBe(true);
    expect(takedownsStore.isHeld(BOOK)).toBe(true);
    expect(takedownsStore.isHeld('33333333-3333-4333-8333-333333333333')).toBe(false);
    expect(takedownsStore.isHeld(null)).toBe(false);
  });

  it('keeps what was known when a read fails', async () => {
    takedownsStore.setForTests(me, [NOTE]);
    apiRequest.mockResolvedValueOnce({ success: false, status: 503 });
    await takedownsStore.load();
    expect(takedownsStore.isHeld(NOTE)).toBe(true);
    apiRequest.mockRejectedValueOnce(new Error('offline'));
    await takedownsStore.load();
    expect(takedownsStore.isHeld(NOTE)).toBe(true);
  });

  it('is the account\'s own: another account signed in reads none of it', () => {
    takedownsStore.setForTests(me, [NOTE]);
    me = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    expect(takedownsStore.isHeld(NOTE)).toBe(false);
    me = null;
    expect(takedownsStore.isHeld(NOTE)).toBe(false);
  });

  it('asks nothing while nobody is signed in', async () => {
    me = null;
    await takedownsStore.load();
    expect(apiRequest).not.toHaveBeenCalled();
  });

  it('reads anything but a list as no answer', () => {
    expect(heldIds({ item_id: NOTE })).toBeNull();
    expect(heldIds([{ item_id: 7 }, { item_id: '' }, null])).toEqual(new Set());
  });
});
