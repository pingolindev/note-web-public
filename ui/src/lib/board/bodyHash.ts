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
 * A board writes the hash of its text beside it (`board_body_hash`, written
 * with every board in lib/noteDocument and the notes store's create). A page
 * from before boards opens a board as its text and saves what it typed there
 * with the board's state and this hash as they were: the text then no longer
 * matches its hash. The notes store keeps such text as a note of its own
 * before the board's next write, and the board wins, so words typed in an
 * older page are never lost silently.
 */
import { blake3 } from '@noble/hashes/blake3';

const HEX = '0123456789abcdef';

export function boardBodyHash(body: string): string {
  const h = blake3(new TextEncoder().encode(`pingolin-note-board-body:v1:${body}`), { dkLen: 16 });
  let out = '';
  for (const b of h) out += HEX[b >> 4] + HEX[b & 15];
  return out;
}

/** A board whose text was edited where boards are not known (an older page). */
export function editedElsewhere(note: { noteType?: string; boardState?: string; boardBodyHash?: string; body: string }): boolean {
  return note.noteType === 'board' && !!note.boardState && typeof note.boardBodyHash === 'string'
    && boardBodyHash(note.body) !== note.boardBodyHash;
}
