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

// Note vault key v2: the re-key pass.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

let account: string | null = 'acct-1';
const versions = new Map<string, 'v1' | 'v2' | null>();
vi.mock('./crypto', () => ({
  expectedAccount: () => (account ? { id: account } : null),
  vaultWrapVersion: (w: string) => versions.get(w) ?? null,
  sealedVaultVersion: (s: { ciphertext: string }) => versions.get(s.ciphertext) ?? null,
}));
let ready = true;
vi.mock('./vaultWriter', () => ({ vaultV2Writes: () => ready }));
const rotateContentKey = vi.fn();
const rotateNotebookContentKey = vi.fn();
vi.mock('./shareUtils', () => ({
  rotateContentKey: (id: string) => rotateContentKey(id),
  rotateNotebookContentKey: (id: string) => rotateNotebookContentKey(id),
}));
let notes: Record<string, unknown>[] = [];
vi.mock('../stores/notes', () => ({ notesStore: { notes: () => notes } }));
let notebooks: { id: string }[] = [];
const nbWraps = new Map<string, { key: string; nonce: string }>();
const nbVersions = new Map<string, number>();
let listSealed: { ciphertext: string; nonce: string } | null = null;
const rewriteListWhole = vi.fn();
vi.mock('../stores/notebooks', () => ({
  notebooksStore: {
    notebooks: () => notebooks,
    notebookWrap: (id: string) => nbWraps.get(id) ?? null,
    notebookVersion: (id: string) => nbVersions.get(id) ?? null,
    listSealedOnServer: () => listSealed,
    rewriteListWhole: () => rewriteListWhole(),
  },
}));

const { rekeyTargets, runVaultRekey } = await import('./vaultRekey');

/** A note of this account with its wrap under `under`. */
function note(id: string, under: 'v1' | 'v2' | null, extra: Record<string, unknown> = {}) {
  versions.set(`w-${id}`, under);
  return { id, deleted: false, wrappedContentKey: `w-${id}`, wrappedContentKeyNonce: 'n', ...extra };
}

const slept: number[] = [];
const sleep = async (ms: number) => { slept.push(ms); };

beforeEach(() => {
  account = 'acct-1';
  ready = true;
  versions.clear();
  nbWraps.clear();
  nbVersions.clear();
  slept.length = 0;
  notebooks = [];
  notes = [];
  listSealed = null;
  rewriteListWhole.mockReset().mockImplementation(async () => { versions.set('list', 'v2'); return true; });
  rotateContentKey.mockReset().mockImplementation(async (id: string) => { versions.set(`w-${id}`, 'v2'); return { rotated: true }; });
  rotateNotebookContentKey.mockReset().mockImplementation(async (id: string) => { versions.set(`nb-${id}`, 'v2'); return { rotated: true }; });
});

afterEach(() => vi.unstubAllGlobals());

describe('what the re-key pass takes', () => {
  it("this account's notes and notebooks under v1, and nothing else", () => {
    notes = [
      note('a', 'v1'),
      note('b', 'v2'),
      note('c', null),
      note('d', 'v1', { deleted: true }),
      note('e', 'v1', { foreignOwner: true }),
      note('f', 'v1', { openedVia: 'share' }),
      note('g', 'v1', { pendingSync: true }),
      { id: 'h', deleted: false, wrappedContentKey: null, wrappedContentKeyNonce: null },
    ];
    notebooks = [{ id: 'n1' }, { id: 'n2' }, { id: 'n3' }];
    for (const [id, under] of [['n1', 'v1'], ['n2', 'v2'], ['n3', 'v1']] as const) {
      nbWraps.set(id, { key: `nb-${id}`, nonce: 'n' });
      versions.set(`nb-${id}`, under);
    }
    nbVersions.set('n1', 3);
    nbVersions.set('n2', 3);
    expect(rekeyTargets()).toEqual([{ kind: 'note', id: 'a' }, { kind: 'notebook', id: 'n1' }]);
    expect(rekeyTargets(new Set(['a']))).toEqual([{ kind: 'notebook', id: 'n1' }]);
  });
});

describe('the re-key pass', () => {
  it('waits a minute, then moves one item at a time, a few seconds apart', async () => {
    notes = [note('a', 'v1'), note('b', 'v1')];
    notebooks = [{ id: 'n1' }];
    nbWraps.set('n1', { key: 'nb-n1', nonce: 'n' });
    versions.set('nb-n1', 'v1');
    nbVersions.set('n1', 2);
    expect(await runVaultRekey({ sleep })).toEqual({ rotated: 3, failed: 0 });
    expect(rotateContentKey.mock.calls.map((c) => c[0])).toEqual(['a', 'b']);
    expect(rotateNotebookContentKey).toHaveBeenCalledWith('n1');
    expect(slept).toEqual([60_000, 3_000, 3_000, 3_000]);
  });

  it('stops at its limit, and tries nothing twice in one load', async () => {
    notes = [note('a', 'v1'), note('b', 'v1'), note('c', 'v1')];
    rotateContentKey.mockImplementation(async () => ({ rotated: false }));
    expect(await runVaultRekey({ sleep, maxPerLoad: 2 })).toEqual({ rotated: 0, failed: 2 });
    expect(rotateContentKey.mock.calls.map((c) => c[0])).toEqual(['a', 'b']);
    rotateContentKey.mockClear();
    expect(await runVaultRekey({ sleep })).toEqual({ rotated: 0, failed: 3 });
    expect(rotateContentKey.mock.calls.map((c) => c[0])).toEqual(['a', 'b', 'c']);
  });

  it('a rotation that throws counts as not moved, and the pass goes on', async () => {
    notes = [note('a', 'v1'), note('b', 'v1')];
    rotateContentKey.mockImplementationOnce(async () => { throw new Error('offline'); });
    expect(await runVaultRekey({ sleep })).toEqual({ rotated: 1, failed: 1 });
  });

  it('stops when the account is no longer ready, or another account signs in', async () => {
    notes = [note('a', 'v1'), note('b', 'v1')];
    rotateContentKey.mockImplementation(async (id: string) => { ready = false; versions.set(`w-${id}`, 'v2'); return { rotated: true }; });
    expect(await runVaultRekey({ sleep })).toEqual({ rotated: 1, failed: 0 });

    ready = true;
    notes = [note('c', 'v1'), note('d', 'v1')];
    rotateContentKey.mockImplementation(async (id: string) => { account = 'acct-2'; versions.set(`w-${id}`, 'v2'); return { rotated: true }; });
    expect(await runVaultRekey({ sleep })).toEqual({ rotated: 1, failed: 0 });
  });

  it('does nothing while the account does not read v2', async () => {
    notes = [note('a', 'v1')];
    ready = false;
    expect(await runVaultRekey({ sleep })).toEqual({ rotated: 0, failed: 0 });
    expect(rotateContentKey).not.toHaveBeenCalled();
  });

  it('runs once at a time in the page, and in one tab of the browser', async () => {
    notes = [note('a', 'v1')];
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const first = runVaultRekey({ sleep: async (ms) => { if (ms === 60_000) await gate; } });
    expect(await runVaultRekey({ sleep })).toEqual({ rotated: 0, failed: 0 });
    release();
    expect(await first).toEqual({ rotated: 1, failed: 0 });

    notes = [note('b', 'v1')];
    vi.stubGlobal('navigator', { locks: { request: async (_n: string, _o: unknown, cb: (l: unknown) => unknown) => cb(null) } });
    expect(await runVaultRekey({ sleep })).toEqual({ rotated: 0, failed: 0 });
    expect(rotateContentKey).not.toHaveBeenCalledWith('b');
  });

  it('writes the notebook list again first when it is under v1, and not when it is under v2 or unknown', async () => {
    notes = [note('a', 'v1')];
    versions.set('list', 'v1');
    listSealed = { ciphertext: 'list', nonce: 'n' };
    expect(await runVaultRekey({ sleep })).toEqual({ rotated: 2, failed: 0 });
    expect(rewriteListWhole).toHaveBeenCalledTimes(1);
    expect(slept).toEqual([60_000, 3_000, 3_000]);

    rewriteListWhole.mockClear();
    notes = [note('b', 'v1')];
    expect(await runVaultRekey({ sleep })).toEqual({ rotated: 1, failed: 0 });
    listSealed = null;
    notes = [note('c', 'v1')];
    expect(await runVaultRekey({ sleep })).toEqual({ rotated: 1, failed: 0 });
    expect(rewriteListWhole).not.toHaveBeenCalled();
  });

  it('a list write that does not land counts as not moved', async () => {
    versions.set('list', 'v1');
    listSealed = { ciphertext: 'list', nonce: 'n' };
    rewriteListWhole.mockImplementation(async () => false);
    expect(await runVaultRekey({ sleep })).toEqual({ rotated: 0, failed: 1 });
  });
});
