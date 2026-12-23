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
 * Shared types for the web editor's importer.
 *
 * Mirrors the Note Android app's `ImportedNote` model exactly: same
 * field names, same enum string values, so the two clients render the
 * same imported content. Don't drift.
 */

import { t } from '../i18n';

export interface ImportedChecklistItem {
  text: string;
  checked: boolean;
}

/**
 * A file that came with a note: a Keep photo, a backup's attachment. The
 * pipeline uploads it into the note once the note exists (pipeline.addFiles).
 */
export interface ImportedAttachment {
  name: string;
  /** Its MIME type as the source gave it; '' when the source did not say. */
  type: string;
  /** Its bytes, read only when they are needed; null when they cannot be read. */
  read: () => Promise<Blob | null>;
  /** A backup's SHA-256 of the bytes (hex): a file that does not match is not added. */
  sha256?: string;
  /** Its attachment id when the backup was made: the note's text, which may
   *  show the image (lib/inlineImages), is rewritten to the file's new id. */
  id?: string;
}

export interface ImportedNote {
  title: string;
  body: string;
  /** "text", "checklist" or "board" (a board from a Pingolin backup or a Trello board). */
  noteType: 'text' | 'checklist' | 'board';
  checklistItems: ImportedChecklistItem[] | null;
  /** A board's own state (lib/board/model), from a Pingolin backup or a Trello board. */
  boardState?: string;
  labels: string[];
  color: string | null;
  isPinned: boolean;
  isArchived: boolean;
  /** epoch millis from the source, or null if unknown. */
  createdAt: number | null;
  updatedAt: number | null;

  // ---- Restore-only fields ------------------------------------------------
  // Set ONLY by the Pingolin backup parser. Keep, Evernote and Standard Notes
  // have no equivalent of any of these, so foreign parsers leave them undefined
  // and the pipeline falls back to its default behaviour. They live here rather
  // than in a parallel type so one pipeline serves both jobs.

  /** The note's original id. Preserving it is what makes restoring the same
   * backup twice converge instead of duplicating: the server answers 409
   * for an id it already has, so the second run is a no-op. A foreign
   * import has no id and gets a fresh one. */
  id?: string;
  sortOrder?: number;
  editMode?: 'rich' | 'markdown';
  notebookId?: string | null;
  /** Content-JSON keys a newer client wrote. Carried verbatim so a restore
   *  from a newer build is not a downgrade. */
  extras?: Record<string, unknown>;

  /** Files to add to the note once it is created. Only for a note this run
   *  creates: a restore's note that was already here keeps what it has. */
  attachments?: ImportedAttachment[];
}

/** The files that came with the notes of a run: added; left out as a kind
 *  Note does not take (Keep voice notes); not added (unreadable, too large, or
 *  storage ran out, which `storageFull` says). */
export interface ImportFiles {
  added: number;
  skipped: number;
  failed: number;
  storageFull: boolean;
}

/** What the import page says about them, a line each. */
export function importFileLines(files: ImportFiles | undefined): string[] {
  if (!files) return [];
  const lines: string[] = [];
  if (files.added > 0) lines.push(t('importer.filesAdded', { count: files.added }));
  if (files.skipped > 0) lines.push(t('importer.filesLeftOut', { count: files.skipped }));
  if (files.failed > 0) {
    lines.push(files.storageFull
      ? t('importer.filesStorageFull', { count: files.failed })
      : t('importer.filesNotAdded', { count: files.failed }));
  }
  return lines;
}

export type ImportSource =
  | 'GOOGLE_KEEP'
  | 'EVERNOTE'
  | 'STANDARD_NOTES'
  | 'PLAIN_TEXT'
  /** A Trello board export: this page's own, not in the list the SDK writes (providerSpecs). */
  | 'TRELLO'
  /** A Pingolin backup being restored, not a foreign file being imported. */
  | 'PINGOLIN_BACKUP';

export type ImportProgress =
  | { kind: 'parsing'; current: number; total: number | null; currentTitle: string | null }
  | { kind: 'note'; note: ImportedNote }
  /** A line for the import page's summary: something that did not come over as it was. */
  | { kind: 'notice'; line: string }
  | { kind: 'done'; total: number }
  | { kind: 'error'; message: string };

export type ImportState =
  | { kind: 'idle' }
  | { kind: 'importing'; current: number; currentTitle: string | null }
  | {
      kind: 'complete';
      /** Notes created. */
      count: number;
      /** A restore's notes that were already this account's (their id's 409 was ours). */
      present?: number;
      /** A restore's notes that could not be restored. */
      failed?: number;
      /** A restore: each backup note id that is here now → the id it is here under
       *  (its own, or the one derived for it when another account holds its own). */
      finalIds?: ReadonlyMap<string, string>;
      /** A restore: the backup note ids this restore created (not the ones already here). */
      createdIds?: ReadonlySet<string>;
      /** Files that came with the notes (see ImportFiles). */
      files?: ImportFiles;
      /** What the parser said did not come over as it was, a line each. */
      notices?: string[];
    }
  | { kind: 'error'; message: string };
