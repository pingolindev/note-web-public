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
 * Files shared into the app from another app (Android's share sheet, the iOS
 * share extension), read from the shell into the page, where the note window
 * adds them the way it adds a pick (attachmentStore.upload): the page seals
 * and uploads them, on both apps, as it does every other file.
 *
 * The shell keeps a copy of what was shared under a batch id (it may lose the
 * right to read the original once the share is over) and opens
 * `/new#shared=<id>` (lib/newNoteLink). The page then asks, on the shell's
 * file channel (lib/shellChannel.ts):
 *
 *   {op:'shared-list', id}                -> {files: [{name, type, size, skipped?}]}
 *   {op:'shared-part', id, file, index}   -> {dataBase64}, 2 MB at a time
 *   {op:'shared-done', id}                -> the shell deletes its copy
 *
 * A file the shell did not keep is listed with why (`skipped`: too-large,
 * too-many, unreadable), so the note can say so. A shell that keeps shared
 * files sets `window.__pingolinSharedIn = 1`.
 */

import { fromB64Fast } from './fastBase64';
import { askShell, shellHook, tellShell } from './shellChannel';
import { t } from './i18n';

/** One part's bytes, as the shells read them. */
export const SHARED_PART_BYTES = 2 * 1024 * 1024;
/** How long the shell has to answer one request. */
export const SHARED_ANSWER_MS = 30_000;

const BATCH = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A batch id as the shells make them (a lowercase UUID), and nothing else. */
export function isSharedBatch(s: unknown): s is string {
  return typeof s === 'string' && BATCH.test(s);
}

type SharedWindow = Window & { __pingolinSharedIn?: unknown };

/** Whether this shell keeps shared files for the page. */
export function shellSharesIn(): boolean {
  return shellHook() !== null && (window as SharedWindow).__pingolinSharedIn === 1;
}

export interface SharedFiles {
  files: File[];
  /** The files the shell did not keep, and why. */
  skipped: { name: string; reason: string }[];
}

/** The files of one share, read whole; null when the shell has none or stops answering. */
export async function readShared(batch: string): Promise<SharedFiles | null> {
  const hook = shellHook();
  if (!hook || !shellSharesIn() || !isSharedBatch(batch)) return null;
  const list = await askShell(hook, { op: 'shared-list', id: batch }, SHARED_ANSWER_MS);
  if (!list || list.ok !== true || !Array.isArray(list.files)) return null;
  const files: File[] = [];
  const skipped: SharedFiles['skipped'] = [];
  for (let file = 0; file < list.files.length; file++) {
    const entry = (list.files[file] ?? {}) as { name?: unknown; type?: unknown; size?: unknown; skipped?: unknown };
    const given = typeof entry.name === 'string' && entry.name ? entry.name : null;
    if (entry.skipped) {
      // Named only in the note's message (skippedMessage): in the language shown.
      skipped.push({
        name: given ?? t('attachments.unnamedSharedFile', { n: file + 1 }),
        reason: typeof entry.skipped === 'string' ? entry.skipped : 'unreadable',
      });
      continue;
    }
    // The name the file goes into the note under: in the language shown, as
    // the note's message names it.
    const name = given ?? t('attachments.unnamedSharedFile', { n: file + 1 });
    const size = entry.size;
    if (typeof size !== 'number' || !Number.isInteger(size) || size < 0) return null;
    const parts: Uint8Array[] = [];
    let got = 0;
    for (let index = 0; index < Math.max(1, Math.ceil(size / SHARED_PART_BYTES)); index++) {
      const part = await askShell(hook, { op: 'shared-part', id: batch, file, index }, SHARED_ANSWER_MS);
      if (!part || part.ok !== true || typeof part.dataBase64 !== 'string') return null;
      let bytes: Uint8Array;
      try {
        bytes = fromB64Fast(part.dataBase64);
      } catch {
        return null;
      }
      got += bytes.length;
      parts.push(bytes);
    }
    if (got !== size) return null;
    files.push(new File(parts as BlobPart[], name, { type: typeof entry.type === 'string' ? entry.type : '' }));
  }
  return { files, skipped };
}

/** What the note says about the files a share could not bring, or ''. */
export function skippedMessage(skipped: SharedFiles['skipped']): string {
  const tooLarge = skipped.filter(s => s.reason === 'too-large').map(s => s.name);
  if (tooLarge.length > 0) return t('attachments.fileTooLarge', { count: tooLarge.length, names: tooLarge.join(', ') });
  if (skipped.length > 0) return t('attachments.couldNotAdd', { count: skipped.length, names: skipped.map(s => s.name).join(', ') });
  return '';
}

/** Tell the shell the page has the files: it deletes its copy. */
export function doneWithShared(batch: string): void {
  const hook = shellHook();
  if (hook && isSharedBatch(batch)) tellShell(hook, { op: 'shared-done', id: batch });
}

// From the `/new` link to the note window it opens: the share waiting for a
// new note's id (NotesView hands it over, NoteModal takes it once).
const waitingFor = new Map<string, string>();

export function handSharedTo(noteId: string, batch: string): void {
  if (isSharedBatch(batch)) waitingFor.set(noteId, batch);
}

export function takeSharedFor(noteId: string): string | undefined {
  const batch = waitingFor.get(noteId);
  waitingFor.delete(noteId);
  return batch;
}
