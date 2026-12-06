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
 * Attachments kept for offline (lib/fileCache.ts): a note's list and the files'
 * ciphertext, per account, the least recently used going first.
 */

// A small in-memory IndexedDB, as idb shows it: enough for what fileCache does.
type Row = Record<string, unknown>;
const dbs = new Map<string, Map<string, Map<string, unknown>>>();
const keyPaths: Record<string, string | undefined> = { blobs: undefined, files: 'id', lists: 'noteId' };
function storeOf(db: Map<string, Map<string, unknown>>, name: string) {
  const s = db.get(name) ?? new Map<string, unknown>();
  db.set(name, s);
  return {
    get: async (key: string) => s.get(key),
    getAll: async () => [...s.values()],
    getAllKeys: async () => [...s.keys()],
    put: async (value: unknown, key?: string) => { s.set(key ?? String((value as Row)[keyPaths[name]!]), value); },
    delete: async (key: string) => { s.delete(key); },
    clear: async () => { s.clear(); },
  };
}
/** WebKit's private window: a Blob cannot be stored, and the transaction aborts. */
let refuseBlobs = false;
function transactionOf(name: string) {
  let abort!: (e: unknown) => void;
  let settled = false;
  const done = new Promise<void>((resolve, reject) => {
    abort = (e) => { settled = true; reject(e); };
    setTimeout(() => { if (!settled) resolve(); }, 0);
  });
  return {
    done,
    objectStore: (store: string) => {
      const s = storeOf(dbNamed(name), store);
      return {
        ...s,
        put: async (value: unknown, key?: string) => {
          if (refuseBlobs && value instanceof Blob) {
            abort(new DOMException('AbortError', 'AbortError'));
            throw new DOMException('Blob or File could not be stored', 'UnknownError');
          }
          return s.put(value, key);
        },
      };
    },
  };
}
/** The database by name at each call, as a real one is: a deleted one is gone for every open handle. */
function dbNamed(name: string) {
  const db = dbs.get(name) ?? new Map<string, Map<string, unknown>>();
  dbs.set(name, db);
  return db;
}
vi.mock('idb', () => ({
  openDB: async (name: string) => {
    dbNamed(name);
    return {
      get: (store: string, key: string) => storeOf(dbNamed(name), store).get(key),
      getAll: (store: string) => storeOf(dbNamed(name), store).getAll(),
      put: (store: string, value: unknown, key?: string) => storeOf(dbNamed(name), store).put(value, key),
      transaction: () => transactionOf(name),
      close: () => {},
    };
  },
  deleteDB: async (name: string) => { dbs.delete(name); },
}));
let account: string | null = 'acct-a';
vi.mock('./account', () => ({ getTabAccount: () => account, isStopped: () => false }));
vi.stubGlobal('indexedDB', { databases: async () => [...dbs.keys()].map(name => ({ name })) });

const fc = await import('./fileCache');
const row = (id: string) => ({ id, encrypted_meta: `m-${id}`, meta_nonce: `n-${id}`, size_bytes: 10 });
/** A Blob that says it is `size` bytes without holding them (and reads back as that many). */
const sized = (size: number) => {
  const b = new Blob(['x']);
  Object.defineProperty(b, 'size', { value: size });
  Object.defineProperty(b, 'arrayBuffer', { value: async () => ({ byteLength: size }) });
  return b;
};

beforeEach(() => {
  dbs.clear();
  account = 'acct-a';
  refuseBlobs = false;
});

describe('a note list kept for offline', () => {
  it('comes back as it was kept', async () => {
    expect(await fc.keptList('n1')).toBeNull();
    await fc.keepList('n1', [row('a1'), row('a2')]);
    expect((await fc.keptList('n1'))!.map(r => r.id)).toEqual(['a1', 'a2']);
  });

  it('and the files of attachments it no longer has go with it', async () => {
    await fc.keepFile('a1', 'n1', 'v1', new Blob(['one']));
    await fc.keepFile('a2', 'n1', 'v2', new Blob(['two']));
    await fc.keepFile('b1', 'n2', 'v1', new Blob(['other note']));
    await fc.keepList('n1', [row('a2')]);
    expect(await fc.keptFile('a1', 'v1')).toBeNull();
    expect(new TextDecoder().decode((await fc.keptFile('a2', 'v2'))!)).toBe('two');
    expect(await fc.keptFile('b1', 'v1')).not.toBeNull();
  });
});

describe('a file kept for offline', () => {
  it('is given back only for the version it was kept under', async () => {
    await fc.keepFile('a1', 'n1', 'card-1', new Blob(['sealed bytes']));
    expect(new TextDecoder().decode((await fc.keptFile('a1', 'card-1'))!)).toBe('sealed bytes');
    // Re-sealed since (a re-key, a Keep): the old copy is not the file now.
    expect(await fc.keptFile('a1', 'card-2')).toBeNull();
  });

  it('where a Blob cannot be stored (a private window), is kept as its bytes, with no stray rejection', async () => {
    refuseBlobs = true;
    await fc.keepFile('a1', 'n1', 'v', new Blob(['sealed in private']));
    await new Promise(res => setTimeout(res, 5));
    const back = await fc.keptFile('a1', 'v');
    expect(back).not.toBeNull();
    expect(new TextDecoder().decode(back!)).toBe('sealed in private');
  });

  it('goes, with its list, when the note leaves the device (ids compared lowercased)', async () => {
    await fc.keepList('n1', [row('a1'), row('a2')]);
    await fc.keepList('n2', [row('b1')]);
    await fc.keepFile('a1', 'n1', 'v', new Blob(['one']));
    await fc.keepFile('a2', 'n1', 'v', new Blob(['two']));
    await fc.keepFile('b1', 'n2', 'v', new Blob(['other note']));
    await fc.forgetNoteFiles('N1');
    expect(await fc.keptFile('a1', 'v')).toBeNull();
    expect(await fc.keptFile('a2', 'v')).toBeNull();
    expect(await fc.keptList('n1')).toBeNull();
    expect(await fc.keptFile('b1', 'v')).not.toBeNull();
    expect(await fc.keptList('n2')).not.toBeNull();
    expect(await fc.keptBytes()).toBe('other note'.length);
  });

  it('is not kept when it is bigger than one file may be', async () => {
    await fc.keepFile('big', 'n1', 'v', sized(fc.FILE_CACHE_MAX_ENTRY_BYTES + 1));
    expect(await fc.keptFile('big', 'v')).toBeNull();
    expect(await fc.keptBytes()).toBe(0);
  });

  it('past the limit in all, the least recently used go first', async () => {
    const each = 20 * 1024 * 1024;
    const count = Math.floor(fc.FILE_CACHE_MAX_BYTES / each);
    let now = 1000;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    for (let i = 0; i < count; i++) {
      now += 10;
      await fc.keepFile(`f${i}`, 'n1', 'v', sized(each));
    }
    now += 10;
    expect(await fc.keptFile('f0', 'v')).not.toBeNull(); // used just now: f1 is the oldest
    now += 10;
    await fc.keepFile('new', 'n1', 'v', sized(each));
    clock.mockRestore();
    expect(await fc.keptFile('f1', 'v')).toBeNull();
    expect(await fc.keptFile('f0', 'v')).not.toBeNull();
    expect(await fc.keptFile('new', 'v')).not.toBeNull();
    expect(await fc.keptBytes()).toBeLessThanOrEqual(fc.FILE_CACHE_MAX_BYTES);
  });

  it('goes when forgotten, and all go when cleared', async () => {
    await fc.keepFile('a1', 'n1', 'v', new Blob(['1']));
    await fc.keepFile('a2', 'n1', 'v', new Blob(['2']));
    await fc.keepList('n1', [row('a1'), row('a2')]);
    await fc.forgetFile('a1');
    expect(await fc.keptFile('a1', 'v')).toBeNull();
    await fc.clearKeptFiles();
    expect(await fc.keptFile('a2', 'v')).toBeNull();
    expect(await fc.keptList('n1')).toBeNull();
  });
});

describe('per account', () => {
  it("another account's tab sees nothing of this one's", async () => {
    await fc.keepFile('a1', 'n1', 'v', new Blob(['mine']));
    account = 'acct-b';
    expect(await fc.keptFile('a1', 'v')).toBeNull();
    account = null;
    expect(await fc.keptFile('a1', 'v')).toBeNull();
    await fc.keepFile('x', 'n', 'v', new Blob(['no account']));
    expect([...dbs.keys()]).toEqual([fc.filesDbName('acct-a'), fc.filesDbName('acct-b')]);
  });

  it('an erased account loses only its own; a session end loses all; a switch keeps the new one', async () => {
    for (const a of ['acct-a', 'acct-b', 'acct-c']) {
      account = a;
      await fc.keepFile('f', 'n', 'v', new Blob([a]));
    }
    dbs.set('pingolin-note-cache.acct-a', new Map());
    await fc.deleteFileCaches({ only: ['acct-b'] });
    expect([...dbs.keys()].filter(n => n.startsWith('pingolin-note-files.')).sort())
      .toEqual([fc.filesDbName('acct-a'), fc.filesDbName('acct-c')]);
    await fc.deleteFileCaches({ allBut: 'acct-c', known: [] });
    expect([...dbs.keys()].filter(n => n.startsWith('pingolin-note-files.'))).toEqual([fc.filesDbName('acct-c')]);
    await fc.deleteFileCaches({ allBut: null, known: ['acct-c'] });
    expect([...dbs.keys()].filter(n => n.startsWith('pingolin-note-files.'))).toEqual([]);
    expect(dbs.has('pingolin-note-cache.acct-a')).toBe(true); // not this module's
  });
});
