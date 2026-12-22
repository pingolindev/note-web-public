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
 * May this account change a note, or only read it?
 *
 * Only read it when the note reached us through a share whose permission is
 * `view`. The server refuses every change such a reader sends: an item write
 * (PUT /items/{id}, 403 share_permission_denied), a live-session frame (the
 * relay drops it) and a session snapshot. So the note window offers none:
 * its title, text, list, labels, colour, notebook and files stay as they are.
 *
 * A note this browser opened through its own vault is ours, whatever the
 * share inbox says (stores/notes `openedWith`). `canWriteNote` in
 * lib/dropOrder asks the same of a drag.
 *
 * The store asks it of the live note and inbox: `notesStore.isReadOnly(id)`.
 * A window that edits a note, of any kind, takes its answer from there.
 */
export function readOnlyNote(
  /** Which key opened the note here (stores/notes `openedWith`); null: neither could be told. */
  openedVia: 'vault' | 'share' | null,
  /** The inbox's share of the note, if there is one. */
  share: { permission: 'edit' | 'view' } | undefined,
): boolean {
  return openedVia !== 'vault' && share?.permission === 'view';
}
