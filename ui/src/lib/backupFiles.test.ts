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
 * A backup with attachments (lib/backupFiles.ts): which files go, what the zip
 * holds, and a restore reading them back, sealed and plain.
 */

const apiRequest = vi.fn();
vi.mock('./apiClient', () => ({ apiRequest: (...a: unknown[]) => apiRequest(...a) }));
vi.mock('../stores/notes', () => ({ notesStore: { notes: () => [], sync: async () => {} } }));
vi.mock('../stores/reminders', () => ({ remindersStore: { reminders: () => [] } }));
vi.mock('../stores/notebooks', () => ({ notebooksStore: { notebooks: () => [] } }));
const fetchAttachmentCiphertext = vi.fn();
vi.mock('./attachmentUpload', async (orig) => {
  const real = await orig<typeof import('./attachmentUpload')>();
  return { ...real, fetchAttachmentCiphertext: (...a: unknown[]) => fetchAttachmentCiphertext(...a) };
});
const openAttachmentMeta = vi.fn();
vi.mock('./attachmentTrust', async (orig) => {
  const real = await orig<typeof import('./attachmentTrust')>();
  return { ...real, openAttachmentMeta: (...a: unknown[]) => openAttachmentMeta(...a) };
});

const { packBackupFiles, sha256Hex, zipSafeName, sizeText, BACKUP_JSON } = await import('./backupFiles');
const { encryptFile } = await import('./attachmentCrypto');
const { backupSealer } = await import('./backupContainer');
const { ZipWriter, crc32, crc32Of } = await import('./backupZip');
const { readBackupFile } = await import('./importers/restoreBackup');
const { parseBackupNotes } = await import('./importers/parsers/pingolinBackup');
const { BACKUP_FORMAT, BACKUP_FORMAT_VERSION } = await import('./backupFormat');
type NoteBackup = import('./backupFormat').NoteBackup;
type BackupFile = import('./backupFormat').BackupFile;

const NOTE = '11111111-1111-4111-8111-111111111111';
const KEY = new Uint8Array(32).fill(5);
const bytesOf = (n: number, seed = 3) => {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = (i * 7 + seed) & 0xff;
  return out;
};
const blobOf = (b: Uint8Array, type = '') => new Blob([b as BlobPart], { type });
const same = async (blob: Blob | null, b: Uint8Array) =>
  !!blob && Buffer.compare(new Uint8Array(await blob.arrayBuffer()), b) === 0;

/**
 * The server lists three files on one note: a photo and a PDF that open under
 * the note's own key, and one flagged (opens only under an old key). Each
 * download is the file itself (the stub stands in for the sealed blob; the
 * real decrypt is checked below on its own).
 */
const PHOTO = bytesOf(70_000);
const PDF = bytesOf(1234, 9);
beforeEach(() => {
  vi.clearAllMocks();
  apiRequest.mockResolvedValue({
    success: true,
    data: [
      { id: 'a1', size_bytes: PHOTO.length + 40, encrypted_meta: 'photo', meta_nonce: 'n' },
      { id: 'a2', size_bytes: 500, encrypted_meta: 'flagged', meta_nonce: 'n' },
      { id: 'a3', size_bytes: PDF.length + 40, encrypted_meta: 'pdf', meta_nonce: 'n' },
    ],
  });
  openAttachmentMeta.mockImplementation((att: { encrypted_meta: string }, _id: string, key: Uint8Array, retired: () => unknown[]) => {
    expect(retired()).toEqual([]);
    if (att.encrypted_meta === 'flagged') return { json: '{}', filename: 'odd.jpg', contentType: 'image/jpeg', key, unconfirmed: true };
    return att.encrypted_meta === 'photo'
      ? { json: '{}', filename: 'Trip/photo.jpg', contentType: 'image/jpeg', key, unconfirmed: false }
      : { json: '{}', filename: '.scan.pdf', contentType: 'application/pdf', key, unconfirmed: false };
  });
});

describe('the files a backup carries', () => {
  it('only those under the note own key, hashed, each at a readable path', async () => {
    const realCrypto = await import('./attachmentCrypto');
    const spy = vi.spyOn(realCrypto, 'decryptResponse');
    spy.mockImplementation(async (_keys, resp, type) => ({ blob: new Blob([await resp.arrayBuffer()], { type }), keyIndex: 0 }));
    fetchAttachmentCiphertext.mockImplementation(async (id: string) => new Response(blobOf(id === 'a1' ? PHOTO : PDF)));
    const progress: string[] = [];
    const packed = await packBackupFiles([{ id: NOTE, key: KEY }], {
      maxBytes: 10 * 1024 * 1024, onProgress: (d, t) => progress.push(`${d}/${t}`),
    });
    spy.mockRestore();
    expect(packed.tooBig).toBe(false);
    expect(fetchAttachmentCiphertext.mock.calls.map(c => c[0])).toEqual(['a1', 'a3']);
    const files = packed.files.get(NOTE)!;
    expect(files.map(f => [f.name, f.type, f.size, f.path])).toEqual([
      ['Trip/photo.jpg', 'image/jpeg', PHOTO.length, `files/${NOTE}/0-Trip_photo.jpg`],
      ['.scan.pdf', 'application/pdf', PDF.length, `files/${NOTE}/1-scan.pdf`],
    ]);
    expect(files[0].sha256).toBe(await sha256Hex(blobOf(PHOTO)));
    expect(packed.entries[0].crc).toBe(crc32(PHOTO));
    expect(progress).toEqual(['0/2', '1/2', '2/2']);
  });

  it('none when they come to more than one backup holds; and nothing is fetched', async () => {
    const packed = await packBackupFiles([{ id: NOTE, key: KEY }], { maxBytes: 1000 });
    expect(packed.tooBig).toBe(true);
    expect(packed.bytes).toBe(PHOTO.length + 40 + PDF.length + 40);
    expect(fetchAttachmentCiphertext).not.toHaveBeenCalled();
  });

  it('a file that cannot be fetched or opened is counted, not carried', async () => {
    fetchAttachmentCiphertext.mockResolvedValue(null);
    const packed = await packBackupFiles([{ id: NOTE, key: KEY }], { maxBytes: 10 * 1024 * 1024 });
    expect(packed.unreadable).toBe(2);
    expect(packed.files.size).toBe(0);
  });

  it('names and sizes as people read them', () => {
    expect(zipSafeName('../a/b\u0001.jpg')).toBe('_a_b_.jpg');
    expect(zipSafeName('...')).toBe('file');
    expect(sizeText(340 * 1024 * 1024)).toBe('340 MB');
    expect(sizeText(1.25 * 1024 ** 3)).toBe('1.3 GB');
    expect(sizeText(1200)).toBe('1 KB');
    expect(sizeText(50 * 1024)).toBe('50 KB');
  });
});

/** A backup .zip as the export writes it (SettingsPanel.exportData). */
async function backupZip(passphrase: string | null, plain: Uint8Array, name: string, type: string) {
  const sealer = passphrase ? await backupSealer(passphrase, 'pingolin-note') : null;
  const data = sealer ? await encryptFile(sealer.filesKey, blobOf(plain)) : blobOf(plain);
  const path = sealer ? `files/${NOTE}/0.sealed` : `files/${NOTE}/0-${name}`;
  const file: BackupFile = { name, type, size: plain.length, sha256: await sha256Hex(blobOf(plain)), path };
  const backup: NoteBackup = {
    format: BACKUP_FORMAT, formatVersion: BACKUP_FORMAT_VERSION, client: 'web', generatedAt: '', isComplete: true,
    counts: { notes: 1, notebooks: 0, reminders: 0, notesWithAttachments: 1 },
    notebooks: [], labelColors: {}, editorModes: {}, notebookShares: {}, reminders: [],
    notes: [{
      id: NOTE, title: 'Trip', body: '', noteType: 'text', color: null, isPinned: false, isArchived: false,
      labels: [], sortOrder: 0, editMode: 'rich', notebookId: null, hasAttachments: true, createdAt: '', updatedAt: '',
    }],
    attachments: [{ noteId: NOTE, filenames: [name], files: [file] }],
  };
  const json = new TextEncoder().encode(JSON.stringify(sealer ? sealer.seal(backup) : backup));
  sealer?.dispose();
  const zip = new ZipWriter();
  zip.add(BACKUP_JSON, blobOf(json), crc32(json));
  zip.add(path, data, await crc32Of(data));
  return zip.finish();
}

describe('a restore reads the files back', () => {
  it('from a plain zip: the note comes with its file, typed', async () => {
    const zip = await backupZip(null, PHOTO, 'photo.jpg', 'image/jpeg');
    const read = await readBackupFile(zip);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.files).toBeDefined();
    const notes = [];
    for await (const ev of parseBackupNotes(read.backup, read.files)) if (ev.kind === 'note') notes.push(ev.note);
    const [a] = notes[0].attachments!;
    expect([a.name, a.type, a.sha256]).toEqual(['photo.jpg', 'image/jpeg', await sha256Hex(blobOf(PHOTO))]);
    const blob = await a.read();
    expect(blob!.type).toBe('image/jpeg');
    expect(await same(blob, PHOTO)).toBe(true);
  });

  it('from a sealed zip: the passphrase opens the document and the files', async () => {
    const zip = await backupZip('correct horse battery', PDF, 'scan.pdf', 'application/pdf');
    const locked = await readBackupFile(zip);
    expect(locked.ok).toBe(false);
    if (!locked.ok) expect(locked.needsPassphrase).toBe(true);
    // The import page asks "try again" only for a passphrase that did not open it.
    if (!locked.ok) expect(locked.wrongPassphrase).toBeUndefined();
    const wrong = await readBackupFile(zip, 'wrong');
    expect(wrong.ok).toBe(false);
    if (!wrong.ok) expect([wrong.needsPassphrase, wrong.wrongPassphrase]).toEqual([true, true]);
    const read = await readBackupFile(zip, 'correct horse battery');
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    const notes = [];
    for await (const ev of parseBackupNotes(read.backup, read.files)) if (ev.kind === 'note') notes.push(ev.note);
    expect(await same(await notes[0].attachments![0].read(), PDF)).toBe(true);
  }, 30_000);

  it('a plain JSON backup carries no files, and restores as before', async () => {
    const zip = await backupZip(null, PHOTO, 'photo.jpg', 'image/jpeg');
    const { openBackupZip } = await import('./backupFiles');
    const json = (await openBackupZip(zip))!.json;
    const read = await readBackupFile(new Blob([json]));
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.files).toBeUndefined();
    const notes = [];
    for await (const ev of parseBackupNotes(read.backup, read.files)) if (ev.kind === 'note') notes.push(ev.note);
    expect(notes[0].attachments).toBeUndefined();
  });
});
