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

const apiRequest = vi.fn();
vi.mock('../apiClient', () => ({ apiRequest: (...a: unknown[]) => apiRequest(...a) }));

const { noticeBody, tellAssignee, resetCardNoticesForTests } = await import('./cardNotice');

beforeEach(() => {
  apiRequest.mockReset();
  resetCardNoticesForTests();
});

const SAM_SHARE = '3f2c8f4e-9a51-4b8e-8d2a-6c1e0b7d5a90';

describe('telling someone a card was given to them', () => {
  /** Never by address: the owner as the owner, anyone else by their share. */
  it('names the owner as the owner, and anyone else by the share they are in the note by; nobody else', () => {
    expect(noticeBody('owner')).toEqual({ to_owner: true });
    expect(noticeBody(`s_${SAM_SHARE}`)).toEqual({ to_share: SAM_SHARE });
    expect(noticeBody('p0123456789abcdef0123')).toBeNull();
    expect(noticeBody('s_not-a-share')).toBeNull();
  });

  it('asks the server, and asks no more once it says the notices are off', async () => {
    apiRequest.mockResolvedValueOnce({ success: false, status: 404, error: 'Not found' });
    await tellAssignee('n1', `s_${SAM_SHARE}`);
    await tellAssignee('n1', 'owner');
    expect(apiRequest).toHaveBeenCalledTimes(1);
    expect(apiRequest).toHaveBeenCalledWith('/api/v1/items/n1/card-notices', { method: 'POST', body: { to_share: SAM_SHARE } });
  });

  it('keeps asking after any other failure', async () => {
    apiRequest.mockResolvedValue({ success: false, status: 503, error: 'down' });
    await tellAssignee('n1', `s_${SAM_SHARE}`);
    await tellAssignee('n1', `s_${SAM_SHARE}`);
    expect(apiRequest).toHaveBeenCalledTimes(2);
  });
});
