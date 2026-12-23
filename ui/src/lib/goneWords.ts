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
 * Words written on this device that the server never got, for a note the server no longer holds
 * (stores/notes `dropGone`). They are kept as a note of their own, as the words of an edit are when
 * the note was deleted elsewhere while the edit waited. A tick, a colour, a pin, a label or a
 * position is not a word: nothing is kept for those.
 */
import type { PendingEdit } from './noteDb';

/** The parts of a note that hold its words. */
export interface Words {
  title?: string | null;
  body?: string | null;
  checklistItems?: readonly { text?: string | null }[] | null;
  /** A note window's checklist (lib/openNoteBase NoteSnap). */
  items?: readonly { text?: string | null }[] | null;
}

/** A note's words, ticks aside: a ticked box in the text reads as an open one. */
export function wordsWithoutTicks(note: Words): string {
  const items = note.checklistItems ?? note.items ?? [];
  const body = (note.body ?? '').replace(/\[[xX ]\]/g, '[ ]');
  return JSON.stringify([note.title ?? '', body, items.map(item => item?.text ?? '')]);
}

/**
 * Whether the words of `now` differ from those of `before`. With nothing to measure from (an entry
 * an older page queued, a board's), any words count.
 */
export function wordsChanged(now: Words, before: Words | null | undefined): boolean {
  return wordsWithoutTicks(now) !== wordsWithoutTicks(before ?? {});
}

/**
 * The note a queued write keeps for its words, or null: an update whose words differ from the
 * version it was made on. Never a create (the server never had that note, and nothing that names it
 * as gone reaches it), and never an entry that owes only a move's sharing.
 */
export function unsentWords<N extends Words>(entry: Pick<PendingEdit, 'op' | 'sharingOnly'> & { note: N; base?: Words } | null | undefined): N | null {
  if (!entry || entry.op !== 'update' || entry.sharingOnly || !entry.note) return null;
  return wordsChanged(entry.note, entry.base) ? entry.note : null;
}
