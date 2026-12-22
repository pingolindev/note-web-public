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
 * What a note is saved as: the document a save encrypts under the note's key.
 *
 * One builder for every write of a whole note (the owner's save in
 * `notesStore.updateNote`, the shared-note save beside it, and the rescue of a
 * copy after a password reset, lib/noteRescue), so that none of them can write
 * a note differently from another. Another client's fields (`extras`) go first,
 * so this client's always win on a clash and a stale extra can never shadow a
 * value just computed.
 */
import type { NoteItem } from '../stores/notes';
import { boardBodyHash } from './board/bodyHash';

/** Someone else's note, opened with their share's key (only such a card carries `ownerNotebookId`). */
function sharedWithUs(note: NoteItem): boolean {
  return note.openedVia === 'share' || note.ownerNotebookId !== undefined;
}

export function noteDocument(existing: NoteItem, content: Partial<NoteItem> = {}) {
  // The cover is written only when there is one, so a note without images
  // carries no `cover` key at all; null in `content` clears it.
  const cover = content.cover !== undefined ? content.cover : (existing.cover ?? null);
  // A board's state, written only on a board (lib/board/model), with its
  // text's hash: a page from before boards edits the text alone (lib/board/bodyHash).
  const boardState = content.boardState ?? existing.boardState;
  const body = content.body ?? existing.body;
  return {
    ...(existing.extras ?? {}),
    title: content.title ?? existing.title,
    body,
    note_type: content.noteType ?? existing.noteType,
    color: content.color !== undefined ? content.color : existing.color,
    is_pinned: content.isPinned ?? existing.isPinned,
    is_archived: content.isArchived ?? existing.isArchived,
    labels: content.labels ?? existing.labels,
    checklist_items: content.checklistItems ?? existing.checklistItems ?? null,
    sort_order: content.sortOrder ?? existing.sortOrder ?? 0,
    edit_mode: content.editMode ?? existing.editMode ?? 'rich',
    // A note shared with us stays in the owner's notebook, whatever the save
    // says. Its card's notebookId is blanked on receive (lib/notebookId), and
    // the note window sends that blank (`notebookId: null`) with every save:
    // written as it came, a recipient's edit would take the note out of the
    // owner's notebook on the owner's devices.
    notebook_id: (sharedWithUs(existing)
      ? (existing.ownerNotebookId ?? null)
      : content.notebookId !== undefined
        ? content.notebookId
        : (existing.notebookId ?? null)) as string | null,
    has_attachments: content.hasAttachments ?? existing.hasAttachments ?? false,
    ...(cover ? { cover } : {}),
    ...(boardState ? { board_state: boardState, board_body_hash: boardBodyHash(body) } : {}),
  };
}
