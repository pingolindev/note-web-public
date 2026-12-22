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
 * An open note and the version of it the server has.
 *
 * The note window copies the note once, when it opens. A sync
 * while it is open (the app coming back to the foreground,
 * another device's edit arriving) moves the store's row on. If
 * the window went on showing the old text and its next save
 * were checked against the store's version, the save would pass
 * and replace the other device's edit with no conflict copy.
 *
 * The window keeps the version its text came from (its base) and saves
 * against that, and decides here what to do when the store's row moves.
 */
import type { ChecklistItem } from './checklistItems';

/** What a save writes: the parts of a note the window edits. */
export interface NoteSnap {
  title: string;
  body: string;
  labels: readonly string[];
  color: string | null;
  notebookId: string | null;
  /**
   * A checklist's items, with their ids, for putting two edits of it
   * together (lib/checklistMerge). Not compared by `sameSnap`: `body` says
   * what they say.
   */
  items?: readonly ChecklistItem[];
}

/**
 * Whether a save is checked against the version the window's text came from.
 *
 * Always, except for a text note whose live session is connected: then
 * everyone's words merge in the session (lib/collab), and the window saves
 * them on top of the newest version. A checklist has no live session, and a
 * session that is not connected merges nothing, so both are checked: a save
 * on an old version is refused (409) and put together with the newer one, or
 * kept as a conflict copy. If this asked "could anyone else be in this note?"
 * instead, a shared checklist would save over the other person's change with
 * no conflict at all.
 */
export function savesAgainstBase(note: { checklist: boolean; liveText: boolean }): boolean {
  return note.checklist || !note.liveText;
}

export function sameSnap(a: NoteSnap, b: NoteSnap): boolean {
  return a.title === b.title
    && a.body === b.body
    && a.labels.length === b.labels.length
    && a.labels.every((l, i) => l === b.labels[i])
    && (a.color ?? null) === (b.color ?? null)
    && (a.notebookId ?? null) === (b.notebookId ?? null);
}

export type BaseStep =
  /** Nothing to do. */
  | 'none'
  /** The server has exactly what the window shows: move the base up to it. */
  | 'advance'
  /** A save is in flight: decide when it has landed. */
  | 'wait'
  /** Unsaved typing on an old base: leave it. The save is refused (409): a
   *  checklist's two edits are put together (lib/checklistMerge), and where
   *  they clash, or for a text note, the store keeps both, the typing as a
   *  "(conflict copy)"; this runs again then. */
  | 'keep-typing'
  /** No edits of ours on top of the base: show the newer version. */
  | 'take-theirs'
  /** Our edits were saved, but not into this note: the server had moved on, so
   *  they went into a conflict copy. Show the newer version, and say where ours went. */
  | 'take-theirs-ours-copied';

export interface BaseInput {
  /** The store's row for this note, or null when it has none. */
  row: { version: number; snap: NoteSnap } | null;
  /** The version the window's text came from, and that version's content. */
  base: { version: number; snap: NoteSnap };
  /** What a save would write now. */
  current: NoteSnap;
  /** Typed since the last save. */
  dirty: boolean;
  /** A save is in flight. */
  saving: boolean;
}

export function nextBaseStep({ row, base, current, dirty, saving }: BaseInput): BaseStep {
  if (!row || row.version <= base.version) return 'none';
  if (sameSnap(row.snap, current)) return 'advance';
  // Only what the window does not edit moved: a pin, archive, attachment or
  // reorder write, this window's own among them. Nothing of ours conflicts with
  // it, and a save carries those fields over from the store's row.
  if (sameSnap(row.snap, base.snap)) return 'advance';
  if (saving) return 'wait';
  if (dirty) return 'keep-typing';
  return sameSnap(current, base.snap) ? 'take-theirs' : 'take-theirs-ours-copied';
}
