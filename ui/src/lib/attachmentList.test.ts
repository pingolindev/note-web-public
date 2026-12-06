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

/** A note's attachment list, online and off (attachmentUpload.listNoteAttachments). */

const apiRequest = vi.fn();
vi.mock('./apiClient', () => ({ apiRequest: (...a: unknown[]) => apiRequest(...a) }));
const keepList = vi.fn(async () => {});
const keptList = vi.fn();
vi.mock('./fileCache', () => ({
  keepList: (...a: unknown[]) => keepList(...(a as [])),
  keptList: (...a: unknown[]) => keptList(...a),
}));

const { listNoteAttachments } = await import('./attachmentUpload');
const row = (id: string) => ({ id, encrypted_meta: `m-${id}`, meta_nonce: `n-${id}`, size_bytes: 10 });

beforeEach(() => {
  vi.clearAllMocks();
  keptList.mockResolvedValue([row('kept')]);
});

describe("a note's attachment list", () => {
  it('from the server: shown, and kept for offline', async () => {
    apiRequest.mockResolvedValue({ success: true, data: [row('a1')] });
    expect(await listNoteAttachments('n1')).toEqual({ rows: [row('a1')], offline: false });
    expect(keepList).toHaveBeenCalledWith('n1', [row('a1')]);
  });

  it('out of reach (no answer, or the server failing): the list last kept, marked offline', async () => {
    for (const failed of [{ success: false, error: 'Network error' }, { success: false, status: 502 }]) {
      apiRequest.mockResolvedValue(failed);
      expect(await listNoteAttachments('n1')).toEqual({ rows: [row('kept')], offline: true });
    }
    expect(keepList).not.toHaveBeenCalled();
  });

  it('refused by the server: nothing, not the kept list', async () => {
    for (const status of [403, 404]) {
      apiRequest.mockResolvedValue({ success: false, status });
      expect(await listNoteAttachments('n1')).toBeNull();
    }
    expect(keptList).not.toHaveBeenCalled();
  });

  it('out of reach with nothing kept: nothing', async () => {
    apiRequest.mockResolvedValue({ success: false, error: 'Network error' });
    keptList.mockResolvedValue(null);
    expect(await listNoteAttachments('n1')).toBeNull();
  });
});
