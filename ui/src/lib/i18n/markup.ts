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
 * Words with a part marked: "Notes shared with you are under <b>Shared with
 * me</b>." A language moves the marked part where its sentence needs it, so a
 * sentence is never cut into pieces that each language would have to order
 * the English way. Tags are lower-case names, not nested; anything else that
 * looks like a tag is text. Rendered by `<Marked>` (Marked.tsx), never as
 * HTML: a note title filled into the words cannot become markup.
 */
export interface Piece {
  text: string;
  /** The tag around this piece, or undefined for plain text. */
  tag?: string;
}

const TAGGED = /<([a-z][a-z0-9]*)>([\s\S]*?)<\/\1>/g;

export function splitMarked(words: string): Piece[] {
  const pieces: Piece[] = [];
  let at = 0;
  for (const m of words.matchAll(TAGGED)) {
    const start = m.index ?? 0;
    if (start > at) pieces.push({ text: words.slice(at, start) });
    pieces.push({ text: m[2], tag: m[1] });
    at = start + m[0].length;
  }
  if (at < words.length) pieces.push({ text: words.slice(at) });
  return pieces;
}

/** The words without their tags (an aria-label, a title attribute). */
export function plainText(words: string): string {
  return splitMarked(words).map((p) => p.text).join('');
}
