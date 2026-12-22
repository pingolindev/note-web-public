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

import type { NoteItem } from '../stores/notes';

/**
 * A new note is written in the note window and saved as it is written.
 *
 * There is no Save or Discard button. A new note is
 * created at its first words, in its text or its title,
 * and from then on saves itself 1.5 s after typing
 * stops, as any note being edited does. The bottom
 * toolbar is there from the very beginning, so a new
 * note has the same tools as any other.
 *
 * "New note" opens the note window on a note that does not exist yet. Its
 * first words create it, under the id the window opened with
 * (`createNote(…, freshId)`), and from then on it is an ordinary note. A note
 * nothing was written in is never created; one emptied again before it is
 * closed is removed, unless something hangs on it (a reminder, an attachment).
 */

export type NewNoteMode = 'text' | 'checklist' | 'board';

export interface NewNoteInit {
  mode?: NewNoteMode;
  /** A board's state, made already: a duplicate of another board (lib/board/duplicate). */
  boardState?: string;
  title?: string;
  body?: string;
  /** A checklist's items, when already split (a restored composer draft). */
  items?: { text: string; checked: boolean }[];
  labels?: string[];
  color?: string | null;
  notebookId?: string | null;
  /** Files shared into the app, for the window to add (lib/shellShared). */
  shared?: string;
}

/** The parts of a note a save writes that hold words. */
export function hasWords(snap: { title: string; body: string }): boolean {
  return snap.title.trim().length > 0 || snap.body.trim().length > 0;
}

/**
 * The items a new checklist starts with. Shared text becomes one item per line,
 * as the composer did: that is what sharing a list into a checklist means. The
 * empty item at the end is the usual "type the next one" row.
 */
/**
 * A new board has something in it: a title, or any change to the board it
 * opened with (`start`, its text then). A duplicate (`whole`: it came with
 * its board) always has: it is made at once, untitled or not, and never
 * dropped as empty.
 */
export function boardWritten(snap: { title: string; body: string }, start: string, whole: boolean): boolean {
  return whole || snap.title.trim().length > 0 || snap.body !== start;
}

export function startingItems(init: NewNoteInit): { text: string; checked: boolean }[] {
  if (init.items?.length) return init.items;
  const lines = (init.body ?? '').split('\n').map(t => t.trim()).filter(Boolean);
  return [...lines.map(text => ({ text, checked: false })), { text: '', checked: false }];
}

/** The note the window opens on: not in the store, not on the server, version 0. */
export function newNoteItem(id: string, init: NewNoteInit, notebookId: string | null): NoteItem {
  const now = new Date().toISOString();
  const checklist = init.mode === 'checklist';
  const board = init.mode === 'board';
  return {
    id,
    title: init.title ?? '',
    // A board's text is written from the board, by the window.
    body: checklist || board ? '' : (init.body ?? ''),
    noteType: board ? 'board' : checklist ? 'checklist' : 'text',
    ...(board && init.boardState ? { boardState: init.boardState } : {}),
    color: init.color ?? null,
    isPinned: false,
    isArchived: false,
    labels: init.labels ?? [],
    checklistItems: checklist ? startingItems(init) : undefined,
    sortOrder: 0,
    editMode: 'rich',
    notebookId: init.notebookId ?? notebookId,
    hasAttachments: false,
    version: 0,
    createdAt: now,
    updatedAt: now,
    deleted: false,
  };
}

/**
 * Closing a note created in this window: removed when it holds no words and
 * nothing hangs on it, as a note nothing was written in is never created.
 */
export function dropOnClose(snap: { title: string; body: string }, hasReminder: boolean, attachments: number): boolean {
  return !hasWords(snap) && !hasReminder && attachments === 0;
}
