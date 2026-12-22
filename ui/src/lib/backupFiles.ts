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
 * A backup with attachments: a .zip of the backup's JSON (`backup.json`) and
 * the account's files (lib/backupZip.ts), and a restore that adds them back.
 *
 * Only files sealed under their note's own key go in. A file that opens only
 * under an old key is flagged in the app (attachmentTrust: it may have been
 * put there by someone who has lost access, and the owner keeps it only after
 * seeing it); a restore re-seals every file under the new note's key, which
 * would make it an ordinary trusted file. So it is named in the manifest, as
 * before, and not carried.
 *
 * In a sealed backup each file is sealed too (the attachment stream format,
 * under a key derived from the passphrase key: backupContainer.backupSealer),
 * and its path in the zip says nothing about it. Either way the manifest, in the
 * JSON, holds each file's SHA-256, so a restore adds only the file the backup
 * wrote: a damaged or swapped one is left out and counted.
 */

import JSZip from 'jszip';
import { apiRequest } from './apiClient';
import { decryptResponse, encryptFile } from './attachmentCrypto';
import { blobKeysFor, openAttachmentMeta, type OpenedMeta } from './attachmentTrust';
import { fetchAttachmentCiphertext } from './attachmentUpload';
import type { BackupFile } from './backupFormat';
import { crc32Of, readZip } from './backupZip';
import { localeTag, t } from './i18n';

/** The backup's JSON, in the zip. */
export const BACKUP_JSON = 'backup.json';
/** A browser builds the zip from parts; past this the files are named, not carried. */
export const BACKUP_FILES_MAX_BYTES = 2 * 1024 * 1024 * 1024;

export interface PackedFiles {
  /** Note id → the files carried for it. */
  files: Map<string, BackupFile[]>;
  /** The zip entries for them, in order. */
  entries: { path: string; data: Blob; crc: number }[];
  /** Over the limit: nothing carried. */
  tooBig: boolean;
  /** What the files to carry come to (the limit's measure). */
  bytes: number;
  /** Files that were to go but could not be read. */
  unreadable: number;
}

interface ToCarry {
  noteId: string;
  index: number;
  id: string;
  name: string;
  type: string;
  key: Uint8Array;
  opened: OpenedMeta;
  size: number;
}

/** A size in the unit a person reads it in: 12 KB, 340 MB, 1.2 GB (one decimal for GB only). */
function sizeIn(bytes: number): { value: number; digits: 0 | 1; unit: 'GB' | 'MB' | 'KB' } {
  if (bytes >= 1024 ** 3) return { value: bytes / 1024 ** 3, digits: 1, unit: 'GB' };
  if (bytes >= 1024 ** 2) return { value: Math.round(bytes / 1024 ** 2), digits: 0, unit: 'MB' };
  return { value: Math.max(1, Math.round(bytes / 1024)), digits: 0, unit: 'KB' };
}

/** A size the way a person reads it, in the language shown: 12 KB, 340 MB, 1.2 GB, "1,2 Go". */
export function sizeText(bytes: number): string {
  const { value, digits, unit } = sizeIn(bytes);
  const n = new Intl.NumberFormat(localeTag(), { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false }).format(value);
  if (unit === 'GB') return t('backup.sizeGb', { n });
  if (unit === 'MB') return t('backup.sizeMb', { n });
  return t('backup.sizeKb', { n });
}

/** The same in English, for the reasons a backup file carries (lib/backupExport.ts): they are the file's, not the page's. */
export function sizeTextInFile(bytes: number): string {
  const { value, digits, unit } = sizeIn(bytes);
  return `${value.toFixed(digits)} ${unit}`;
}

/** A name a zip path can hold: no folders, no leading dots, not too long. */
export function zipSafeName(name: string): string {
  const cleaned = name.replace(/[\\/\u0000-\u001f]/g, '_').replace(/^\.+/, '').slice(0, 120).trim();
  return cleaned || 'file';
}

export async function sha256Hex(blob: Blob): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
  return Array.from(digest, b => b.toString(16).padStart(2, '0')).join('');
}

/**
 * The account's files for a backup: each note's list, each file opened under
 * the note's own key, then fetched, hashed, sealed when `filesKey` is given,
 * and placed. `onProgress(done, total)` as they go.
 */
export async function packBackupFiles(
  notes: { id: string; key: Uint8Array }[],
  opts: { filesKey?: Uint8Array; maxBytes: number; onProgress?: (done: number, total: number) => void },
): Promise<PackedFiles> {
  const toCarry: ToCarry[] = [];
  for (const note of notes) {
    const r = await apiRequest<Array<{ id: string; size_bytes: number; encrypted_meta: string; meta_nonce: string }>>(
      `/api/v1/items/${note.id}/attachments`,
    );
    if (!r.success || !Array.isArray(r.data)) continue;
    let index = 0;
    for (const att of r.data) {
      // No old keys: what opens only under one is not carried (see the header).
      const opened = openAttachmentMeta(att, note.id, note.key, () => []);
      if (!opened || opened.unconfirmed) continue;
      toCarry.push({
        noteId: note.id, index: index++, id: att.id, name: opened.filename || 'file',
        type: opened.contentType, key: note.key, opened, size: Number(att.size_bytes) || 0,
      });
    }
  }
  const bytes = toCarry.reduce((sum, c) => sum + c.size, 0);
  const files = new Map<string, BackupFile[]>();
  const entries: PackedFiles['entries'] = [];
  if (bytes > opts.maxBytes) return { files, entries, tooBig: true, bytes, unreadable: 0 };

  let unreadable = 0;
  for (const [done, c] of toCarry.entries()) {
    opts.onProgress?.(done, toCarry.length);
    const resp = await fetchAttachmentCiphertext(c.id);
    const dec = resp ? await decryptResponse(blobKeysFor(c.opened, c.key), resp, c.type || 'application/octet-stream') : null;
    if (!dec) {
      unreadable++;
      continue;
    }
    const plain = dec.blob;
    const sha256 = await sha256Hex(plain);
    const data = opts.filesKey ? await encryptFile(opts.filesKey, plain) : plain;
    const path = opts.filesKey
      ? `files/${c.noteId}/${c.index}.sealed`
      : `files/${c.noteId}/${c.index}-${zipSafeName(c.name)}`;
    entries.push({ path, data, crc: await crc32Of(data) });
    const list = files.get(c.noteId) ?? [];
    list.push({ name: c.name, type: c.type, size: plain.size, sha256, path, id: c.id.toLowerCase() });
    files.set(c.noteId, list);
  }
  opts.onProgress?.(toCarry.length, toCarry.length);
  return { files, entries, tooBig: false, bytes, unreadable };
}

/** A backup zip's JSON, and its files by path. */
export interface OpenedBackupZip {
  json: string;
  read(path: string): Promise<Blob | null>;
}

/**
 * Open a backup zip: one this app wrote is read by slicing (its entries are
 * stored); any other (re-made by a zip tool, compressed) through JSZip, which
 * holds it all in memory.
 */
export async function openBackupZip(file: Blob): Promise<OpenedBackupZip | null> {
  const zip = await readZip(file);
  const own = zip?.entries.get(BACKUP_JSON);
  if (zip && own && own.method === 0) {
    const json = await (await zip.open(own))?.text();
    if (json === undefined) return null;
    return {
      json,
      read: async (path) => {
        const entry = zip.entries.get(path);
        return entry ? zip.open(entry) : null;
      },
    };
  }
  let other: JSZip;
  try {
    other = await JSZip.loadAsync(await file.arrayBuffer());
  } catch {
    return null;
  }
  const entry = other.file(BACKUP_JSON);
  if (!entry) return null;
  const json = await entry.async('string');
  return {
    json,
    read: async (path) => {
      const e = other.file(path);
      return e ? new Blob([(await e.async('uint8array')) as BlobPart]) : null;
    },
  };
}

/** Where a restore reads a backup's files from. */
export interface BackupFileSource {
  read(file: BackupFile): Promise<Blob | null>;
}

/** A zip's files for a restore, opened with the backup's files key when it is sealed. */
export function backupFileSource(zip: OpenedBackupZip, filesKey?: Uint8Array): BackupFileSource {
  return {
    async read(file) {
      const blob = await zip.read(file.path).catch(() => null);
      if (!blob) return null;
      if (!filesKey) return blob.slice(0, blob.size, file.type);
      const dec = await decryptResponse([filesKey], new Response(blob), file.type || 'application/octet-stream');
      return dec ? dec.blob : null;
    },
  };
}
