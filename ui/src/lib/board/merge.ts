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
 * A board's save, made whole: the notes store loads this (a chunk of its own,
 * with Yjs, fetched the first time a board is saved) to merge the board a save
 * writes with the board the store's row already holds. A board's write is
 * therefore never older than anything this device has seen of it, and a save
 * the server refuses as stale goes again with the server's board merged in
 * (stores/notes updateNote): never a conflict copy.
 */

import { boardMarkdown, loadBoard, mergeStates, readBoard } from './model';
import { stateFromBase64, stateToBase64 } from './session';
import { errorLine } from '../errorLine';

/** Every given state of one board as one, with the text it is written as; null when none reads. */
export function mergeBoardFields(states: (string | null | undefined)[]): { boardState: string; body: string } | null {
  const bytes = states.map(stateFromBase64).filter((b): b is Uint8Array => b !== null);
  if (bytes.length === 0) return null;
  let merged: Uint8Array;
  try {
    merged = mergeStates(bytes);
  } catch (e) {
    console.warn('[note/board] states did not merge', errorLine(e));
    return null;
  }
  const doc = loadBoard(merged);
  const body = boardMarkdown(readBoard(doc));
  doc.destroy();
  return { boardState: stateToBase64(merged), body };
}
