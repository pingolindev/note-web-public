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

import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * Every start looks for the database older builds kept (adoptLegacyCache), and
 * the look must not create it: when there is none, the upgrade that opening it
 * would run is aborted. idb gives every transaction a `done` promise, which the
 * abort rejects with "AbortError". Nothing awaited it, so each start of the app
 * (browser, iOS, Android) left an unhandled rejection, seen as a page error in
 * Chromium, Firefox and WebKit on every load.
 */

let opened = 0;
vi.mock('idb', () => ({
  // What idb 8 does for a database that does not exist: the upgrade runs with
  // a transaction whose `done` rejects when it is aborted, and the open fails.
  openDB: async (_name: string, _version: number | undefined, opts?: {
    upgrade?: (db: unknown, oldVersion: number, newVersion: number, tx: unknown) => void;
  }) => {
    opened++;
    let rejectDone: (e: unknown) => void = () => {};
    const done = new Promise<void>((_, reject) => { rejectDone = reject; });
    let aborted = false;
    const tx = { done, abort: () => { aborted = true; rejectDone(new DOMException('AbortError', 'AbortError')); } };
    opts?.upgrade?.({}, 0, 1, tx);
    if (aborted) throw new DOMException('The upgrade was aborted', 'AbortError');
    return { close: () => {} };
  },
  deleteDB: async () => {},
}));

const { adoptLegacyCache } = await import('./noteDb');

const unhandled: unknown[] = [];
const onUnhandled = (reason: unknown) => { unhandled.push(reason); };

afterEach(() => { process.off('unhandledRejection', onUnhandled); });

describe('looking for the older database when there is none', () => {
  it('finds nothing, creates nothing, and leaves no unhandled rejection', async () => {
    process.on('unhandledRejection', onUnhandled);
    await adoptLegacyCache('0e0e0e0e-0000-4000-8000-00000000000e', true);
    // Unhandled rejections are reported once the current turn has finished.
    await new Promise(r => setTimeout(r, 20));
    expect(opened).toBe(1);
    expect(unhandled.map(e => String(e))).toEqual([]);
  });
});
