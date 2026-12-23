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

// Note vault key v2, the writer's gate.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const enabled = vi.fn(() => true);
vi.mock('./pqWriters', () => ({ pqSealWritersEnabled: () => enabled() }));
let registered: unknown = null;
vi.mock('./crypto', () => ({ setVaultV2WriteGate: (g: unknown) => { registered = g; } }));

const w = await import('./vaultWriter');

beforeEach(() => {
  enabled.mockReturnValue(true);
  w.forgetNoteReads();
  w.setNoteReadsRefresher(async () => {});
});

afterEach(() => vi.restoreAllMocks());

describe('the vault v2 writer gate', () => {
  it('is what crypto.ts asks', () => {
    expect(registered).toBe(w.vaultV2Writes);
  });

  it('opens only with writers on and every Note session reading v2', () => {
    expect(w.vaultV2Writes()).toBe(false);
    w.noteReadsFrom({ pq_reads: { track: 1, note: 3 } });
    expect(w.vaultV2Writes()).toBe(true);
    w.noteReadsFrom({ pq_reads: { track: 3, note: 1 } });
    expect(w.vaultV2Writes()).toBe(false);
    w.noteReadsFrom({ pq_reads: { track: 3, note: 3 } });
    enabled.mockReturnValue(false);
    expect(w.vaultV2Writes()).toBe(false);
  });

  it('an answer without a reading, or a malformed one, is no', () => {
    for (const data of [{}, null, { pq_reads: null }, { pq_reads: { note: '3' } }, { pq_reads: { note: -1 } }, { pq_reads: { note: 2.5 } }]) {
      w.noteReadsFrom({ pq_reads: { note: 3 } });
      w.noteReadsFrom(data);
      expect(w.vaultV2Writes(), JSON.stringify(data)).toBe(false);
    }
  });

  it('a reading older than ten minutes is no, and is asked again once', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    w.noteReadsFrom({ pq_reads: { note: 3 } });
    now.mockReturnValue(1_000_000 + 11 * 60 * 1000);
    // As /auth/me does, the answer comes after an await.
    const refresh = vi.fn(async () => { await Promise.resolve(); w.noteReadsFrom({ pq_reads: { note: 3 } }); });
    w.setNoteReadsRefresher(refresh);
    expect(w.vaultV2Writes()).toBe(false);
    expect(w.vaultV2Writes()).toBe(false);
    expect(refresh).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(w.vaultV2Writes()).toBe(true));
  });

  it('a sign-out forgets the reading', () => {
    w.noteReadsFrom({ pq_reads: { note: 3 } });
    w.forgetNoteReads();
    expect(w.vaultV2Writes()).toBe(false);
  });
});
