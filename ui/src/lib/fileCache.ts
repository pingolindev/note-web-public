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

/**
 * Attachments kept in the browser for use offline, and each note's attachment
 * list, so a note opened without a connection still shows its files.
 *
 * Only what the server sent is kept: a file's ciphertext, exactly as stored,
 * and the list's rows, whose names and types are sealed. Nothing here opens
 * without the note's key, which the page holds only while it is signed in
 * (unlike the note cache in noteDb, which is plaintext by design).
 *
 * A file is kept when it is fetched to be shown (the strip, the viewer, a
 * download), up to FILE_CACHE_MAX_ENTRY_BYTES each and FILE_CACHE_MAX_BYTES in
 * all, the least recently used going first. It is kept under its metadata
 * nonce as well as its id: a re-key or a Keep seals a file's metadata again,
 * with a new nonce, and the old copy is then simply never asked for. A list is
 * kept each time it comes from the server, and the files of attachments it no
 * longer has go with it.
 *
 * One database per account (`pingolin-note-files.<account>`), deleted with the
 * note cache on every session end (noteDb.clearLocalCache) and with an erased or
 * replaced account's (forgetAccountCache, keepOnlyAccountCache). A note that
 * leaves the note cache takes its files with it (noteDb.removeNote).
 */

import { deleteDB, openDB, type IDBPDatabase } from 'idb';
import { getTabAccount, isStopped } from './account';
import type { AttachmentRow } from './attachmentUpload';

const DB_PREFIX = 'pingolin-note-files';
const DB_VERSION = 1;
/** Attachment id → its ciphertext. */
const STORE_BLOBS = 'blobs';
/** Attachment id → what eviction reads: { id, noteId, version, size, usedAt }. */
const STORE_FILES = 'files';
/** Note id → { noteId, rows, savedAt }. */
const STORE_LISTS = 'lists';

/** One file kept at most this big (the encrypted size): larger ones stream, uncached. */
export const FILE_CACHE_MAX_ENTRY_BYTES = 25 * 1024 * 1024;
/** All files kept, at most. */
export const FILE_CACHE_MAX_BYTES = 250 * 1024 * 1024;

interface FileRecord { id: string; noteId: string; version: string; size: number; usedAt: number }

export function filesDbName(account: string): string {
  return `${DB_PREFIX}.${account}`;
}

let dbPromise: Promise<IDBPDatabase> | null = null;
let dbAccount: string | null = null;

function close(): void {
  const open = dbPromise;
  dbPromise = null;
  dbAccount = null;
  void open?.then(d => d.close()).catch(() => {});
}

function db(): Promise<IDBPDatabase> {
  const account = getTabAccount();
  if (!account || isStopped() || typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('No account for the file cache'));
  }
  if (!dbPromise || dbAccount !== account) {
    close();
    dbAccount = account;
    dbPromise = openDB(filesDbName(account), DB_VERSION, {
      upgrade(d) {
        if (!d.objectStoreNames.contains(STORE_BLOBS)) d.createObjectStore(STORE_BLOBS);
        if (!d.objectStoreNames.contains(STORE_FILES)) d.createObjectStore(STORE_FILES, { keyPath: 'id' });
        if (!d.objectStoreNames.contains(STORE_LISTS)) d.createObjectStore(STORE_LISTS, { keyPath: 'noteId' });
      },
      // Another tab deleting it (a wipe): let it.
      blocking(_current, _blocked, event) {
        (event.target as IDBDatabase).close();
        if (dbAccount === account) close();
      },
      terminated() {
        if (dbAccount === account) close();
      },
    });
  }
  return dbPromise;
}

/**
 * A transaction whose `done` is answered at once: an aborted one rejects it,
 * and a write that fails first leaves it unawaited (idb; an unanswered one is
 * an unhandled "AbortError"). Awaiting it later still rejects for the awaiter.
 */
function transaction(d: IDBPDatabase, stores: string[]) {
  const tx = d.transaction(stores, 'readwrite');
  tx.done.catch(() => {});
  return tx;
}

/** The note's attachment list as last kept, or null. */
export async function keptList(noteId: string): Promise<AttachmentRow[] | null> {
  try {
    const rec = (await (await db()).get(STORE_LISTS, noteId)) as { rows?: unknown } | undefined;
    return Array.isArray(rec?.rows) ? (rec!.rows as AttachmentRow[]) : null;
  } catch {
    return null;
  }
}

/** Keep the note's attachment list; the kept files of attachments it no longer has go. */
export async function keepList(noteId: string, rows: AttachmentRow[]): Promise<void> {
  try {
    const d = await db();
    const ids = new Set(rows.map(r => r.id));
    const tx = transaction(d, [STORE_LISTS, STORE_FILES, STORE_BLOBS]);
    await tx.objectStore(STORE_LISTS).put({ noteId, rows, savedAt: Date.now() });
    for (const rec of (await tx.objectStore(STORE_FILES).getAll()) as FileRecord[]) {
      if (rec.noteId === noteId && !ids.has(rec.id)) {
        await tx.objectStore(STORE_FILES).delete(rec.id);
        await tx.objectStore(STORE_BLOBS).delete(rec.id);
      }
    }
    await tx.done;
  } catch { /* a cache */ }
}

/**
 * A kept file's ciphertext, when it is the one for this `version` (the row
 * as it was kept), as bytes: decrypted from bytes in memory, not from a Blob's
 * stream, which WebKit reads through its network loader (offline emulation
 * fails it with "Blob loading failed"). A file is at most
 * FILE_CACHE_MAX_ENTRY_BYTES, so holding it whole is fine.
 */
export async function keptFile(id: string, version: string): Promise<ArrayBuffer | null> {
  try {
    const d = await db();
    const rec = (await d.get(STORE_FILES, id)) as FileRecord | undefined;
    if (!rec || rec.version !== version) return null;
    const value = (await d.get(STORE_BLOBS, id)) as Blob | ArrayBuffer | undefined;
    const bytes = value instanceof ArrayBuffer ? value : value instanceof Blob ? await value.arrayBuffer() : null;
    if (!bytes || bytes.byteLength !== rec.size) return null;
    void d.put(STORE_FILES, { ...rec, usedAt: Date.now() }).catch(() => {});
    return bytes;
  } catch {
    return null;
  }
}

/** Keep a file's ciphertext; the least recently used go until all fit. */
export async function keepFile(id: string, noteId: string, version: string, blob: Blob): Promise<void> {
  if (blob.size > FILE_CACHE_MAX_ENTRY_BYTES) return;
  if (await store(id, noteId, version, blob, blob.size)) return;
  // WebKit in a private window cannot keep a Blob in IndexedDB: its bytes, then.
  try {
    await store(id, noteId, version, await blob.arrayBuffer(), blob.size);
  } catch { /* a cache */ }
}

async function store(id: string, noteId: string, version: string, value: Blob | ArrayBuffer, size: number): Promise<boolean> {
  try {
    const d = await db();
    const tx = transaction(d, [STORE_FILES, STORE_BLOBS]);
    await tx.objectStore(STORE_BLOBS).put(value, id);
    await tx.objectStore(STORE_FILES).put({ id, noteId, version, size, usedAt: Date.now() } satisfies FileRecord);
    const all = ((await tx.objectStore(STORE_FILES).getAll()) as FileRecord[]).sort((a, b) => a.usedAt - b.usedAt);
    let total = all.reduce((n, r) => n + r.size, 0);
    for (const rec of all) {
      if (total <= FILE_CACHE_MAX_BYTES) break;
      if (rec.id === id) continue;
      await tx.objectStore(STORE_FILES).delete(rec.id);
      await tx.objectStore(STORE_BLOBS).delete(rec.id);
      total -= rec.size;
    }
    await tx.done;
    return true;
  } catch {
    return false; // a cache: full storage just means it is not kept
  }
}

/** Forget one kept file (deleted, or its copy would not open). */
export async function forgetFile(id: string): Promise<void> {
  try {
    const d = await db();
    const tx = transaction(d, [STORE_FILES, STORE_BLOBS]);
    await tx.objectStore(STORE_FILES).delete(id);
    await tx.objectStore(STORE_BLOBS).delete(id);
    await tx.done;
  } catch { /* a cache */ }
}

/** What this account's kept files come to. */
export async function keptBytes(): Promise<number> {
  try {
    return ((await (await db()).getAll(STORE_FILES)) as FileRecord[]).reduce((n, r) => n + r.size, 0);
  } catch {
    return 0;
  }
}

/**
 * A note gone from this device (deleted, or a share that ended): its list and
 * its kept files go too (noteDb.removeNote). Ids compared lowercased.
 */
export async function forgetNoteFiles(noteId: string): Promise<void> {
  const want = noteId.toLowerCase();
  try {
    const d = await db();
    const tx = transaction(d, [STORE_LISTS, STORE_FILES, STORE_BLOBS]);
    for (const key of await tx.objectStore(STORE_LISTS).getAllKeys()) {
      if (String(key).toLowerCase() === want) await tx.objectStore(STORE_LISTS).delete(key);
    }
    for (const rec of (await tx.objectStore(STORE_FILES).getAll()) as FileRecord[]) {
      if (rec.noteId.toLowerCase() !== want) continue;
      await tx.objectStore(STORE_FILES).delete(rec.id);
      await tx.objectStore(STORE_BLOBS).delete(rec.id);
    }
    await tx.done;
  } catch { /* a cache */ }
}

/** Forget this account's kept files and lists (Settings). */
export async function clearKeptFiles(): Promise<void> {
  try {
    const d = await db();
    const tx = transaction(d, [STORE_FILES, STORE_BLOBS, STORE_LISTS]);
    await Promise.all([tx.objectStore(STORE_FILES).clear(), tx.objectStore(STORE_BLOBS).clear(), tx.objectStore(STORE_LISTS).clear()]);
    await tx.done;
  } catch { /* a cache */ }
}

/**
 * Delete file caches: `{ only }` those accounts'; `{ allBut }` every one this
 * browser has (the accounts the note cache knows, and any other it lists)
 * except that account's, or all of them for null. Waits only while nothing
 * blocks a delete (another tab is told to close it, and it completes then).
 */
export async function deleteFileCaches(
  which: { only: string[] } | { allBut: string | null; known: string[] },
): Promise<void> {
  const keep = 'only' in which ? null : which.allBut;
  const names = new Set<string>();
  if ('only' in which) {
    for (const a of which.only) names.add(filesDbName(a));
  } else {
    for (const a of which.known) if (a !== keep) names.add(filesDbName(a));
    try {
      for (const d of (await globalThis.indexedDB?.databases?.()) ?? []) {
        if (d.name?.startsWith(`${DB_PREFIX}.`) && d.name !== (keep ? filesDbName(keep) : '')) names.add(d.name);
      }
    } catch { /* not listable here: the accounts known are the list */ }
  }
  if (dbAccount && names.has(filesDbName(dbAccount))) close();
  await Promise.all([...names].map(name => new Promise<void>(resolve => {
    try {
      deleteDB(name, { blocked: () => resolve() }).then(() => resolve(), () => resolve());
    } catch {
      resolve();
    }
  })));
}
