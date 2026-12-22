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

import { mergeText } from './noteMerge';

/**
 * What a text note's window does when its live session has joined
 * (lib/collab): the words it shows from then on, whether they go into the
 * shared text as this device's edit, and what is kept apart.
 *
 * `opened` is the text the session was opened with, `typed` the window's text
 * now (words typed while the session joined, or a newer version taken in),
 * `shared` the session's text. Nothing typed: the shared text, as it is. Typed
 * words go in line by line (lib/noteMerge), and on a clash with what someone
 * changed meanwhile neither is lost: the shared text stays, and the typed
 * version is kept apart (the window keeps it as a conflict copy).
 */
export function joinedText(opened: string, typed: string, shared: string): { text: string; edit: boolean; keepApart: string | null } {
  if (typed === opened || typed === shared) return { text: shared, edit: false, keepApart: null };
  const merged = mergeText(opened, typed, shared);
  if (merged === null) return { text: shared, edit: false, keepApart: typed };
  return { text: merged, edit: merged !== shared, keepApart: null };
}

/**
 * Both versions in the note's text, the shared one first: what the window
 * puts in when typed words that clash could not be kept in a copy of their own.
 */
export function bothVersions(shared: string, typed: string): string {
  return `${shared.replace(/\n+$/, '')}\n\n${typed}`;
}
