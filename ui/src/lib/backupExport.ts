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
 * The backup export: Settings' Export, and the waiting screen's "Save my
 * notes" (components/AwaitingParent.tsx), which have to write the same file.
 * Moved here from SettingsPanel unchanged; the caller passes the notes.
 */
import { apiRequest } from './apiClient';
import { SHELL_SAVE_PARTS_MAX_BYTES, shellSave, shellSaveAvailable, shellSaveOk } from './shellSave';
import { BACKUP_FORMAT, BACKUP_FORMAT_VERSION, type BackupAttachmentRef, type NoteBackup } from './backupFormat';
import { backupSealer } from './backupContainer';
import { BACKUP_FILES_MAX_BYTES, BACKUP_JSON, packBackupFiles, sizeTextInFile, type PackedFiles } from './backupFiles';
import { ZipWriter, crc32 } from './backupZip';
import { decryptWithContentKey, unwrapContentKeyWithVault } from './crypto';
import { getRetained } from './retainedKeys';
import { t } from './i18n';
import type { NoteItem } from '../stores/notes';
import { errorLine } from './errorLine';

/** What goes in the file. */
export interface BackupSource {
  /** The account's own notes, never one shared with it. */
  notes: NoteItem[];
  /** The account's notes this client couldn't open, sorted: the file says they are missing. */
  undecryptableNoteIds: string[];
  notebooks: readonly { id: string; name: string }[];
  labelColors: Record<string, string>;
  editorModes: Record<string, string>;
  /** The account's default editor mode, or null while it has none. */
  defaultEditorMode?: string | null;
  /** Who each notebook is shared with. A restore never applies it. */
  notebookShares: Record<string, readonly { email: string; permission: 'edit' | 'view' }[]>;
  /** Every reminder: all are counted, the dismissed ones are left out. */
  reminders: readonly { id: string; itemId: string; triggerAt: string; repeatRule: string | null; dismissed: boolean }[];
}

export interface BackupOptions {
  /** Seal the file with this passphrase; empty: a readable file. */
  passphrase: string;
  /** Put the notes' files in it (a .zip), as far as one backup can hold them. */
  includeFiles: boolean;
  /** "Adding files: n of m" while files are packed; '' when done. */
  onProgress?: (line: string) => void;
}

export type BackupResult = { ok: true } | { ok: false; error: string };

/**
 * Write a backup this app can read back (see lib/backupFormat).
 *
 * A handful of fields off `NoteItem` is not enough: a checklist note would
 * come out empty (its items live in `checklistItems`, not `body`), every note
 * would come out unfiled (no `notebookId`) and nothing could be matched on
 * re-import (no `id`). This writes the whole note plus the organisation that
 * lives outside notes (notebooks, label colours, editor-mode pins, reminders)
 * and says what it could not bring. Says whether the file reached the user
 * (or the shell took it), and why not.
 */
export async function exportBackup(source: BackupSource, opts: BackupOptions): Promise<BackupResult> {
  const byId = new Map(source.notes.map(n => [n.id, n]));
  /** The note's content key, unwrapped from its vault-wrapped copy. */
  const contentKeyFor = (noteId: string): Uint8Array | null => {
    const note = byId.get(noteId);
    if (!note?.wrappedContentKey || !note?.wrappedContentKeyNonce) return null;
    try {
      return unwrapContentKeyWithVault(note.wrappedContentKey, note.wrappedContentKeyNonce);
    } catch {
      return null;
    }
  };
  /**
   * Name the files a backup cannot carry.
   *
   * The bytes stay out (object storage, 100MB a user on the free tier alone),
   * but "3 notes lost their attachments" is not enough to act on; the point of
   * the manifest is to tell someone what to go and find. Filenames live in each
   * attachment's `encrypted_meta`, sealed under the note's content key, so this
   * is a fetch plus a decrypt per note rather than a field we already had.
   *
   * Best-effort per note and per attachment: a note whose list won't load, or a
   * blob whose metadata won't open, contributes `null` rather than failing the
   * export. A backup missing a filename is a smaller loss than no backup.
   */
  const attachmentManifest = async (notes: { id: string }[]) => {
    return Promise.all(notes.map(async (n) => {
      try {
        const res = await apiRequest<any[]>(`/api/v1/items/${n.id}/attachments`);
        if (!res.success || !Array.isArray(res.data)) return { noteId: n.id, filenames: null };

        const key = contentKeyFor(n.id);
        if (!key) return { noteId: n.id, filenames: null };

        // Mirrors AttachmentButton's decrypt, including the owner fallback to
        // retired keys: a blob sealed before a re-key still has its metadata
        // under the old key, and the owner can always open their own.
        let retained: Uint8Array[] | null = null;
        const filenames = res.data.map((att) => {
          try {
            let metaJson = decryptWithContentKey(
              { ciphertext: att.encrypted_meta, nonce: att.meta_nonce }, key, n.id,
            );
            if (!metaJson) {
              if (retained === null) retained = getRetained(n.id);
              for (const rk of retained) {
                metaJson = decryptWithContentKey(
                  { ciphertext: att.encrypted_meta, nonce: att.meta_nonce }, rk, n.id,
                );
                if (metaJson) break;
              }
            }
            if (!metaJson) return null;
            return JSON.parse(metaJson).filename ?? null;
          } catch {
            return null;
          }
        }).filter((f): f is string => typeof f === 'string' && f.length > 0);

        return { noteId: n.id, filenames };
      } catch {
        return { noteId: n.id, filenames: null };
      }
    }));
  };
  let sealer: Awaited<ReturnType<typeof backupSealer>> | null = null;
  try {
    // The caller's own notes, never one shared with it (see SettingsPanel's exportData).
    const notes = source.notes;
    const incompleteReasons: string[] = [];

    // The reasons are part of the file, not of this page: every client writes
    // them in English (Android's BackupFormat, iOS's BackupExport), and a
    // restore shows them as written and looks for "attachment" in them
    // (importers/restoreBackup backupWarnings). So they stay English here.
    //
    // Notes this client could not open are not in `notes` at all (the sync
    // loop skips a row it cannot decrypt), so without the count below they
    // would leave the file silently short while `isComplete` covered only
    // attachments. A backup that omits notes without saying so is the one
    // failure this whole envelope exists to prevent.
    const undecryptableNoteIds = source.undecryptableNoteIds;
    const unreadable = undecryptableNoteIds.length;
    if (unreadable > 0) {
      // Says may, not will. The confident version ("signing in where the key
      // lives … will include them") is wrong whenever no key exists anywhere:
      // notes wrapped under a superseded vault key, with
      // /auth/previous-identities returning an empty list, can never be
      // opened. Telling somebody their notes are retrievable when they are
      // not is worse than saying it is uncertain.
      incompleteReasons.push(
        `${unreadable} note(s) couldn't be opened in this browser and are not in this file. ` +
        `Another device that can open them, or restoring your data from before a password reset, may be able to export them.`
      );
    }

    const withAttachments = notes.filter(n => n.hasAttachments);
    // The files first, when asked for: what they come to decides whether
    // they go, and the document (sealed last, since it lists them) says so.
    // A sealed export derives its key once, here; the files are sealed under
    // a key from it.
    const pass = opts.passphrase;
    sealer = pass ? await backupSealer(pass, 'pingolin-note') : null;
    let packed: PackedFiles | null = null;
    if (opts.includeFiles && withAttachments.length > 0) {
      const keyed = withAttachments
        .map(n => ({ id: n.id, key: contentKeyFor(n.id) }))
        .filter((n): n is { id: string; key: Uint8Array } => n.key !== null);
      packed = await packBackupFiles(keyed, {
        filesKey: sealer?.filesKey,
        // The app saves a file in parts up to its limit; the JSON goes too.
        maxBytes: shellSaveAvailable() ? SHELL_SAVE_PARTS_MAX_BYTES - 32 * 1024 * 1024 : BACKUP_FILES_MAX_BYTES,
        onProgress: (done, total) => opts.onProgress?.(t('backup.addingFiles', { done, total })),
      });
    }
    const carried = packed && !packed.tooBig ? packed : null;
    const manifest: BackupAttachmentRef[] = await attachmentManifest(withAttachments);
    if (carried) {
      for (const ref of manifest) {
        const files = carried.files.get(ref.noteId);
        if (files) ref.files = files;
      }
      const short = manifest.filter(ref => (ref.files?.length ?? 0) < (ref.filenames?.length ?? 1)).length;
      if (short > 0) {
        incompleteReasons.push(
          `${short} note(s) have files this backup doesn't contain: files marked as not confirmed, or ones that couldn't be read.`
        );
      }
    } else if (withAttachments.length > 0) {
      incompleteReasons.push(packed?.tooBig
        ? `${withAttachments.length} note(s) have attachments, ${sizeTextInFile(packed.bytes)} in all, more than one backup can hold here. This backup lists them but does not contain the files.`
        : `${withAttachments.length} note(s) have attachments. Backups list attachments but do not contain the files themselves.`);
    }

    // Strip the cached recipient keys. They are a wrapping shortcut, and a key
    // that has since rotated wraps future notes for the wrong party. A restore
    // must look recipients up fresh.
    const notebookShares: Record<string, { email: string; permission: 'edit' | 'view' }[]> = {};
    for (const [notebookId, recipients] of Object.entries(source.notebookShares)) {
      notebookShares[notebookId] = recipients.map(r => ({ email: r.email, permission: r.permission }));
    }

    const backup: NoteBackup = {
      format: BACKUP_FORMAT,
      formatVersion: BACKUP_FORMAT_VERSION,
      client: 'web',
      generatedAt: new Date().toISOString(),
      isComplete: incompleteReasons.length === 0,
      ...(incompleteReasons.length > 0 ? { incompleteReasons } : {}),
      ...(undecryptableNoteIds.length > 0 ? { undecryptableNoteIds } : {}),
      counts: {
        notes: notes.length,
        notebooks: source.notebooks.length,
        reminders: source.reminders.length,
        notesWithAttachments: withAttachments.length,
      },
      notebooks: source.notebooks.map(nb => ({ id: nb.id, name: nb.name })),
      labelColors: source.labelColors,
      editorModes: source.editorModes,
      ...(source.defaultEditorMode ? { defaultEditorMode: source.defaultEditorMode } : {}),
      notebookShares,
      notes: notes.map(n => ({
        id: n.id,
        title: n.title,
        body: n.body,
        noteType: n.noteType,
        color: n.color,
        isPinned: n.isPinned,
        isArchived: n.isArchived,
        labels: n.labels,
        ...(n.checklistItems ? { checklistItems: n.checklistItems } : {}),
        ...(n.boardState ? { boardState: n.boardState } : {}),
        sortOrder: n.sortOrder,
        editMode: n.editMode,
        notebookId: n.notebookId,
        hasAttachments: n.hasAttachments,
        createdAt: n.createdAt,
        updatedAt: n.updatedAt,
        ...(n.extras ? { extras: n.extras } : {}),
      })),
      reminders: source.reminders
        .filter(r => !r.dismissed)
        .map(r => ({ id: r.id, itemId: r.itemId, triggerAt: r.triggerAt, repeatRule: r.repeatRule })),
      attachments: manifest,
    };

    // Seal it if the user gave a passphrase. Without one this stays the
    // readable file another app can import.
    const body = sealer
      ? JSON.stringify(sealer.seal(backup), null, 2)
      : JSON.stringify(backup, null, 2);
    const day = new Date().toISOString().slice(0, 10);
    let exportName = `pingolin-notes-${day}.json`;
    let exportType = 'application/json';
    let file: Blob = new Blob([body], { type: exportType });
    if (carried) {
      // The JSON and the files, in one .zip (lib/backupZip.ts).
      const zip = new ZipWriter();
      const json = new TextEncoder().encode(body);
      zip.add(BACKUP_JSON, new Blob([json as BlobPart]), crc32(json));
      for (const entry of carried.entries) zip.add(entry.path, entry.data, entry.crc);
      file = zip.finish();
      exportName = `pingolin-notes-${day}.zip`;
      exportType = 'application/zip';
    }
    // In the Android shell, hand the bytes over (blob: anchors are inert in
    // a WebView); in a browser, the anchor download works as usual.
    if (shellSaveAvailable()) {
      const result = await shellSave(exportName, exportType, file);
      if (!shellSaveOk(result)) {
        // Reported through the dialog that asked for the export, not
        // `alert()`. This branch only runs inside a shell, and a shell is
        // the one place `alert()` cannot work: iOS implements no
        // WKUIDelegate panel method so it is a silent no-op, and Android
        // draws the browser's own `The page at "https://…" says:` box.
        // Returning false keeps the dialog open so the message has
        // somewhere to appear.
        return {
          ok: false,
          error: result === 'too-large'
            ? t('backup.tooLargeForApp')
            : t('backup.saveFailed'),
        };
      }
      return { ok: true };
    }
    const url = URL.createObjectURL(file);
    const a = document.createElement('a');
    a.href = url;
    a.download = exportName;
    a.click();
    // Not at once: a large download can still be reading the Blob.
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return { ok: true };
  } catch (e) {
    console.error('export failed:', errorLine(e));
    return { ok: false, error: t('backup.exportFailed') };
  } finally {
    sealer?.dispose();
    opts.onProgress?.('');
  }
}
