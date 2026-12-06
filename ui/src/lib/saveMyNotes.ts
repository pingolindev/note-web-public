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
 * "Save my notes" on the waiting screen (components/AwaitingParent.tsx).
 *
 * A child's account whose approval was withdrawn, or ran out, waits for a
 * parent again, and auth deletes it 60 days later. Its notes are still on the
 * server until then, and the child may save them with the same export as
 * Settings (lib/backupExport.ts). The child may only read meanwhile: what is
 * saved is read from the server, and nothing is written.
 */
import { notesStore, type NoteItem } from '../stores/notes';
import { remindersStore } from '../stores/reminders';
import type { BackupSource } from './backupExport';

/**
 * What "Save my notes" saves: the notes on the server, and over them what this
 * browser wrote and couldn't send (a write refused until a parent approves is
 * kept queued). Null when the server couldn't be read.
 */
export async function readOwnBackup(): Promise<BackupSource | null> {
  const own = await notesStore.readOwnNotes();
  if (!own) return null;
  const unsent = await notesStore.unsentOwnNotes();
  const notes = withUnsent(own.notes, unsent);
  const opened = new Set(unsent.map(n => n.id.toLowerCase()));
  const undecryptableNoteIds = own.undecryptableNoteIds.filter(id => !opened.has(id.toLowerCase()));
  // Nothing to save (an account never approved, usually): nothing more to ask.
  if (notes.length === 0) return { ...own, notes, undecryptableNoteIds, reminders: [] };
  const reminders = await remindersStore.readAll();
  return reminders ? { ...own, notes, undecryptableNoteIds, reminders } : null;
}

/** The server's notes, each replaced by this browser's unsent copy where it has one, then the notes only it has. */
export function withUnsent(server: NoteItem[], unsent: NoteItem[]): NoteItem[] {
  const local = new Map(unsent.map(n => [n.id.toLowerCase(), n]));
  const known = new Set(server.map(n => n.id.toLowerCase()));
  return [
    ...server.map(n => local.get(n.id.toLowerCase()) ?? n),
    ...unsent.filter(n => !known.has(n.id.toLowerCase())),
  ];
}

/** The button shows only when there is something to save: a note that opens here. */
export function notesToSave(source: BackupSource | null | undefined): source is BackupSource {
  return !!source && source.notes.length > 0;
}

/** Whether any of them has files: then the dialog asks whether to include them. */
export function notesWithFiles(source: BackupSource | null | undefined): boolean {
  return !!source && source.notes.some(n => n.hasAttachments);
}
