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
 * A note's title is one line of text, shown wrapped over as many lines as it
 * needs. The field is a textarea, so a line break could reach it by a paste,
 * a drop or a title made elsewhere: each one reads as a space, a Windows
 * "\r\n" as one space. Typing Enter moves on instead (NoteModal titleKeyDown
 * / titleBeforeInput).
 */
const LINE_BREAK = /\r\n|[\r\n\u2028\u2029\v\f]/g;

export function oneLine(text: string): string {
  return text.replace(LINE_BREAK, ' ');
}

/** Where a caret at `caret` in `text` sits once `text` is one line. */
export function caretInOneLine(text: string, caret: number): number {
  return oneLine(text.slice(0, caret)).length;
}
