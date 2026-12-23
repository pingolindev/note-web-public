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

import { takedownsStore } from '../stores/takedowns';
import { notebooksStore } from '../stores/notebooks';

/**
 * Whether filing `noteId` into `notebookId` is refused: a copyright takedown
 * holds the note (stores/takedowns) and the notebook has people, on its owner's
 * list or because it was shared with this account. The server refuses the move
 * too (it leaves the note where it was); asked here first, the page says why
 * (`notes.takenDownMove`) instead of the note going back where it was. Taking a
 * note out of a notebook is always open.
 */
export function takedownRefusesMove(noteId: string, notebookId: string | null | undefined): boolean {
  if (!notebookId || !takedownsStore.isHeld(noteId)) return false;
  return notebooksStore.getNotebookShares(notebookId).length > 0
    || notebooksStore.notebookOpenedVia(notebookId) === 'share';
}
