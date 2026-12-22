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
 * The Pingolin Note backup format: one shape, shared by every client.
 *
 * A client-specific export would carry its own subset of a
 * note under its own field names (`content` vs `body`,
 * snake_case vs camelCase), and none would carry enough to
 * rebuild a note, so the same account would produce different,
 * equally lossy answers depending on which device the user
 * reached for.
 *
 *   So: one envelope, defined here, with a version on it. A restore reads this
 *   and nothing else.
 *
 * What it deliberately does not carry
 *   - Attachment bytes, in the JSON. They live in object storage, and embedding
 *     them turns a text file into something a browser cannot build. The
 *     manifest below names them, so a restore can say what it could not bring
 *     back rather than silently dropping it. An export with attachments is a
 *     .zip instead (lib/backupFiles.ts): this JSON as `backup.json`, the files
 *     beside it, and each manifest entry lists the files it carries (`files`).
 *   - Cached key material for notebook share recipients (their public keys and
 *     user ids). A restore must look those up fresh: reusing a cached key
 *     wraps a note for whoever held that key, which after a rotation is the
 *     wrong party. Emails and permissions survive; the crypto does not.
 *   - Anything belonging to other people: notes shared with this user, and the
 *     share grants other users hold.
 */

import { t } from './i18n';
import { isEditorMode } from './editorModeOverrides';

export const BACKUP_FORMAT = 'pingolin-note-backup';
/** Bump only for a breaking change; readers must reject a version they predate. */
export const BACKUP_FORMAT_VERSION = 2;

export interface BackupChecklistItem {
  text: string;
  checked: boolean;
}

/**
 * A note, whole. Field names match `NoteItem` in stores/notes.ts so the mapping
 * is a rename-free copy in both directions: casual renaming between formats
 * is how they diverge.
 */
export interface BackupNote {
  /** Preserved so a re-import is idempotent: the server answers 409 for an
   * item id it already has, so restoring the same file twice converges
   * instead of duplicating. */
  id: string;
  title: string;
  body: string;
  noteType: string;
  color: string | null;
  isPinned: boolean;
  isArchived: boolean;
  labels: string[];
  checklistItems?: BackupChecklistItem[];
  /** A board's own state (note type "board"), as the note keeps it: base64 of
   *  its Yjs document (lib/board/model). `body` is the board as text. */
  boardState?: string;
  sortOrder: number;
  editMode: 'rich' | 'markdown';
  notebookId: string | null;
  hasAttachments: boolean;
  createdAt: string;
  updatedAt: string;
  /** Fields a newer client wrote that this one does not model. Carried verbatim
   *  for the same reason the note content JSON carries them: dropping them here
   *  would make a backup a downgrade. */
  extras?: Record<string, unknown>;
}

export interface BackupNotebook {
  id: string;
  name: string;
}

export interface BackupReminder {
  id: string;
  itemId: string;
  triggerAt: string;
  repeatRule: string | null;
}

export interface BackupShareRecipient {
  email: string;
  permission: 'edit' | 'view';
}

/** A file a .zip backup carries (lib/backupFiles.ts). */
export interface BackupFile {
  name: string;
  type: string;
  /** Bytes of the file itself. */
  size: number;
  /** Hex SHA-256 of the file itself: a restore adds only a file that matches. */
  sha256: string;
  /** Where it is in the zip (sealed in a sealed backup, under a name that says nothing). */
  path: string;
  /** Its attachment id when the backup was made: the note's text refers to it
   *  where the image is shown in the text (lib/inlineImages), and a restore,
   *  which gives the file a new id, rewrites the text to match. */
  id?: string;
}

/** Named, and in a .zip backup carried. See the header. */
export interface BackupAttachmentRef {
  noteId: string;
  /** Null when the client could not read the attachment list for that note. */
  filenames: string[] | null;
  /** In a .zip backup, the files it carries: those sealed under the note's own
   *  key (a file flagged as opened only under an old key is named, not carried). */
  files?: BackupFile[];
}

export interface NoteBackup {
  format: typeof BACKUP_FORMAT;
  formatVersion: number;
  /** Which client wrote it, useful when a restore hits a client-specific gap. */
  client: string;
  generatedAt: string;
  /** False when the writer knew it was leaving something out. A restore shows
   *  this to the user before it starts. */
  isComplete: boolean;
  /** Human-readable reasons `isComplete` is false. */
  incompleteReasons?: string[];
  /**
   * Ids of the account's own notes this client could not decrypt, so they are
   * NOT in `notes`.
   *
   * The ids and not just a count, because a count cannot be chased. Some wraps
   * can open under neither the current vault key nor any recovered previous
   * one: with `/auth/previous-identities` returning an empty list, no key for
   * them exists anywhere. Only the ids make that diagnosable; "6 note(s)"
   * leaves nobody able to say which.
   *
   * These are ciphertext the account can no longer open,
   * which under E2EE is not something the server can
   * repair. So they are listed, never omitted silently.
   */
  undecryptableNoteIds?: string[];
  counts: {
    notes: number;
    notebooks: number;
    reminders: number;
    notesWithAttachments: number;
  };
  notebooks: BackupNotebook[];
  /** label → colour hex, from the user metadata blob. */
  labelColors: Record<string, string>;
  /** noteId → pinned editor mode. Lives in metadata, not in note bodies, so it
   *  is not covered by the notes array. */
  editorModes: Record<string, string>;
  /** The account's default editor mode (`defaultEditorMode` of the metadata
   *  blob, lib/defaultEditorMode), when it has one. Absent in older files. */
  defaultEditorMode?: string;
  /** notebookId → recipients, minus their cached keys. */
  notebookShares: Record<string, BackupShareRecipient[]>;
  notes: BackupNote[];
  reminders: BackupReminder[];
  attachments: BackupAttachmentRef[];
}

/**
 * Is this parsed JSON a backup this build can read?
 *
 * Deliberately strict about the envelope and forgiving about the contents: a
 * missing optional section restores as empty, but a file from a future format
 * version is refused outright rather than half-read. Half-restoring a format you
 * do not understand is how you get a partial account that looks whole.
 */
export function validateBackup(parsed: unknown): { ok: true; backup: NoteBackup } | { ok: false; error: string } {
  if (typeof parsed !== 'object' || parsed === null) {
    return { ok: false, error: t('backup.notABackup') };
  }
  const b = parsed as Record<string, unknown>;
  if (b.format !== BACKUP_FORMAT) {
    return { ok: false, error: t('backup.notANoteBackup') };
  }
  const version = typeof b.formatVersion === 'number' ? b.formatVersion : 0;
  if (version > BACKUP_FORMAT_VERSION) {
    return {
      ok: false,
      error: t('backup.newerBackup'),
    };
  }
  if (!Array.isArray(b.notes)) {
    return { ok: false, error: t('backup.missingNotes') };
  }
  return {
    ok: true,
    backup: {
      format: BACKUP_FORMAT,
      formatVersion: version,
      client: typeof b.client === 'string' ? b.client : 'unknown',
      generatedAt: typeof b.generatedAt === 'string' ? b.generatedAt : '',
      isComplete: b.isComplete !== false,
      incompleteReasons: Array.isArray(b.incompleteReasons) ? b.incompleteReasons as string[] : undefined,
      undecryptableNoteIds: Array.isArray(b.undecryptableNoteIds)
        ? (b.undecryptableNoteIds as string[]).filter(x => typeof x === 'string')
        : undefined,
      counts: (b.counts as NoteBackup['counts']) ?? {
        notes: (b.notes as unknown[]).length, notebooks: 0, reminders: 0, notesWithAttachments: 0,
      },
      notebooks: Array.isArray(b.notebooks) ? b.notebooks as BackupNotebook[] : [],
      labelColors: (b.labelColors as Record<string, string>) ?? {},
      editorModes: (b.editorModes as Record<string, string>) ?? {},
      ...(isEditorMode(b.defaultEditorMode) ? { defaultEditorMode: b.defaultEditorMode } : {}),
      notebookShares: (b.notebookShares as Record<string, BackupShareRecipient[]>) ?? {},
      notes: b.notes as BackupNote[],
      reminders: Array.isArray(b.reminders) ? b.reminders as BackupReminder[] : [],
      attachments: Array.isArray(b.attachments) ? b.attachments as BackupAttachmentRef[] : [],
    },
  };
}
