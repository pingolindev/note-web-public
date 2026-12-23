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

// Retiring the classical copies for Note's shares: a note this account owns and shares, whose key
// still reaches someone in a box, is re-keyed once every holder reads seals alone; the rotation
// itself seals the new key to each of them alone (shareUtils, tested there).
import { describe, it, expect, beforeEach, vi } from 'vitest';

let account: string | null = 'acct-1';
vi.mock('./crypto', () => ({ expectedAccount: () => (account ? { id: account } : null) }));
let writers = true;
vi.mock('./pqWriters', () => ({ pqSealAloneWritersEnabled: () => writers, READS_SHARE_SEAL_ALONE: 16 }));
const rotateContentKey = vi.fn();
const rotateNotebookContentKey = vi.fn();
vi.mock('./shareUtils', () => ({
  rotateContentKey: (id: string) => rotateContentKey(id),
  rotateNotebookContentKey: (id: string) => rotateNotebookContentKey(id),
}));
let notes: Record<string, unknown>[] = [];
vi.mock('../stores/notes', () => ({ notesStore: { notes: () => notes } }));
let notebooks: { id: string }[] = [];
const nbVersions = new Map<string, number>();
vi.mock('../stores/notebooks', () => ({
  notebooksStore: { notebooks: () => notebooks, notebookVersion: (id: string) => nbVersions.get(id) ?? null },
}));
vi.mock('./askTwice', () => ({ askTwice: (ask: () => unknown) => ask() }));
type Row = { recipient_email: string; has_wrap?: boolean; has_box?: boolean };
let shares: Record<string, Row[] | null> = {};
let reads: Record<string, number | null> = {};
let lookupFails = false;
const asked: string[] = [];
vi.mock('./apiClient', () => ({
  apiRequest: async (path: string, init?: { body?: { emails: string[] } }) => {
    asked.push(path);
    const m = path.match(/^\/api\/v1\/items\/([^/]+)\/shares$/);
    if (m) return shares[m[1]] ? { success: true, data: shares[m[1]] } : { success: false, error: 'no' };
    if (path === '/api/v1/users/public-keys') {
      if (lookupFails) return { success: false, error: 'no' };
      return { success: true, data: { users: init!.body!.emails.map((email) => ({ email, pq_reads: reads[email] ?? null })) } };
    }
    throw new Error(`unexpected ${path}`);
  },
}));

function installStorage() {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: Storage }).localStorage = {
    get length() { return m.size; },
    clear: () => m.clear(),
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    key: (i: number) => Array.from(m.keys())[i] ?? null,
    removeItem: (k: string) => { m.delete(k); },
    setItem: (k: string, v: string) => { m.set(k, String(v)); },
  };
}

const { shareSealsAloneCandidates, needsSealsAloneRekey, runShareSealsAlone, SHARE_SEALS_ALONE_EVERY_MS } = await import('./shareSealsAlone');

const T0 = Date.UTC(2026, 11, 6);
const note = (id: string, extra: Record<string, unknown> = {}) => ({ id, isShared: true, deleted: false, ...extra });
const sleep = async () => {};

beforeEach(() => {
  installStorage();
  account = 'acct-1';
  writers = true;
  lookupFails = false;
  asked.length = 0;
  shares = {};
  reads = {};
  notes = [];
  notebooks = [];
  nbVersions.clear();
  rotateContentKey.mockReset().mockResolvedValue({ rotated: true });
  rotateNotebookContentKey.mockReset().mockResolvedValue({ rotated: true });
});

describe('which notes are looked at', () => {
  it("this account's own shared notes, not in the trash, synced, not looked at for a day", () => {
    notes = [
      note('a'),
      note('b', { isShared: false }),
      note('c', { deleted: true }),
      note('d', { foreignOwner: true }),
      note('e', { openedVia: 'share' }),
      note('f', { pendingSync: true }),
      note('g'),
    ];
    const ids = (c: { id: string }[]) => c.map((x) => x.id);
    expect(ids(shareSealsAloneCandidates({}, T0))).toEqual(['a', 'g']);
    expect(ids(shareSealsAloneCandidates({ a: T0 - 1000 }, T0)), 'a looked at an hour ago').toEqual(['g']);
    expect(ids(shareSealsAloneCandidates({ a: T0 - SHARE_SEALS_ALONE_EVERY_MS }, T0, new Set(['g'])))).toEqual(['a']);
  });

  it("then this account's own notebooks with a version, as notebooks", () => {
    notes = [note('a')];
    notebooks = [{ id: 'nb1' }, { id: 'nb2' }];
    nbVersions.set('nb1', 3);
    expect(shareSealsAloneCandidates({}, T0)).toEqual([{ kind: 'note', id: 'a' }, { kind: 'notebook', id: 'nb1' }]);
  });
});

describe('when a note needs a fresh key', () => {
  it('only when some holder still has a box and every holder reads seals alone', async () => {
    shares.n = [
      { recipient_email: 'Bo@x.test', has_wrap: true, has_box: true },
      { recipient_email: 'al@x.test', has_wrap: true, has_box: false },
      { recipient_email: 'invited@x.test', has_wrap: false, has_box: false },
    ];
    reads = { 'Bo@x.test': 1 | 2 | 16, 'al@x.test': 16 };
    expect(await needsSealsAloneRekey('n')).toBe(true);
    reads['al@x.test'] = 1 | 2;
    expect(await needsSealsAloneRekey('n'), 'one holder does not read seals alone').toBe(false);
    reads['al@x.test'] = null;
    expect(await needsSealsAloneRekey('n'), 'one holder has no X-Wing key').toBe(false);
    shares.n = [{ recipient_email: 'al@x.test', has_wrap: true, has_box: false }];
    expect(await needsSealsAloneRekey('n'), 'no box left').toBe(false);
  });

  it('no answer from the server is neither', async () => {
    expect(await needsSealsAloneRekey('missing')).toBeNull();
    shares.n = [{ recipient_email: 'bo@x.test', has_wrap: true, has_box: true }];
    lookupFails = true;
    expect(await needsSealsAloneRekey('n')).toBeNull();
  });
});

describe('the pass', () => {
  it('re-keys the notes that need it, marks what it settled, and leaves a failure for the next load', async () => {
    notes = [note('needs'), note('fine'), note('fails'), note('unknown')];
    shares = {
      needs: [{ recipient_email: 'bo@x.test', has_box: true, has_wrap: true }],
      fine: [{ recipient_email: 'bo@x.test', has_box: false, has_wrap: true }],
      fails: [{ recipient_email: 'bo@x.test', has_box: true, has_wrap: true }],
    };
    reads = { 'bo@x.test': 16 };
    rotateContentKey.mockImplementation(async (id: string) => ({ rotated: id !== 'fails' }));
    const r = await runShareSealsAlone({ sleep, now: () => T0 });
    expect(r).toEqual({ rotated: 1, failed: 2, looked: 4 });
    expect(rotateContentKey.mock.calls.map((c) => c[0])).toEqual(['needs', 'fails']);
    const checked = JSON.parse(localStorage.getItem('pingolin.note.share_seals_alone.checked.acct-1')!);
    expect(Object.keys(checked).sort()).toEqual(['fine', 'needs']);
  });

  it('a notebook that needs it is rotated as a notebook', async () => {
    notebooks = [{ id: 'nb1' }];
    nbVersions.set('nb1', 2);
    shares = { nb1: [{ recipient_email: 'bo@x.test', has_box: true, has_wrap: true }] };
    reads = { 'bo@x.test': 16 };
    expect(await runShareSealsAlone({ sleep, now: () => T0 })).toEqual({ rotated: 1, failed: 0, looked: 1 });
    expect(rotateNotebookContentKey).toHaveBeenCalledWith('nb1');
    expect(rotateContentKey).not.toHaveBeenCalled();
  });

  it('nothing where this page does not write seals alone, with no account, or beyond the per-load limit', async () => {
    notes = [note('a'), note('b'), note('c')];
    shares = { a: [], b: [], c: [] };
    writers = false;
    expect(await runShareSealsAlone({ sleep, now: () => T0 })).toEqual({ rotated: 0, failed: 0, looked: 0 });
    writers = true;
    account = null;
    expect(await runShareSealsAlone({ sleep, now: () => T0 })).toEqual({ rotated: 0, failed: 0, looked: 0 });
    account = 'acct-1';
    expect((await runShareSealsAlone({ sleep, now: () => T0, maxPerLoad: 2 })).looked).toBe(2);
    expect(asked.filter((p) => p.endsWith('/shares'))).toHaveLength(2);
  });
});
