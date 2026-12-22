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
 * "Duplicate" on a board's card in the grid: the state of a new board made
 * from it (lib/board/model duplicateState). A chunk of its own, with Yjs,
 * loaded when it is first used, so the grid does not carry the board code.
 */

import { duplicateState } from './model';
import { openBoardDoc, stateToBase64 } from './session';

export function duplicateOf(note: { boardState?: string; body: string }): string {
  const doc = openBoardDoc(note.boardState, note.body);
  const state = stateToBase64(duplicateState(doc));
  doc.destroy();
  return state;
}
