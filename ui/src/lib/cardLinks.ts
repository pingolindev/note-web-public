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
 * Links on a note's card: what a click on the card does, and where a long
 * note's card stops.
 *
 * A web address in a note is a link in the preview and in
 * hybrid. A card draws the same links (lib/noteLinks), so
 * they work there too: a click on a link opens only the
 * link, and a click anywhere else on the card opens the
 * note.
 */

/** What a click on a card does: open the note, toggle its selection, or leave the link to open by itself. */
export type CardClick = 'open' | 'select' | 'link';

/**
 * What a click on a card does.
 * - While cards are being selected, a click anywhere selects, and a link's
 *   own opening is held back.
 * - Otherwise a click on a link opens the link alone (it is a
 *   target=_blank anchor: a new tab, or the system browser in the phone apps),
 *   and Ctrl/Cmd on it is the browser's own, a tab in the background.
 * - Ctrl/Cmd-click elsewhere toggles the selection; any other click opens the note.
 * A card that cannot be selected (a note in the inbox) only opens or links.
 */
export function cardClickAction(p: { selectable: boolean; selecting: boolean; onLink: boolean; modifier: boolean }): CardClick {
  if (p.selectable && p.selecting) return 'select';
  if (p.onLink) return 'link';
  if (p.selectable && p.modifier) return 'select';
  return 'open';
}

/** How much of a note's text its card draws. */
export const CARD_EXCERPT = 500;

/**
 * The part of `body` a card draws: all of it, or its first `max` characters
 * and "...". A web address the cut would split ends the excerpt before it
 * instead: the half before the cut would be drawn as a link to an address
 * that is not the note's.
 */
export function cardExcerpt(body: string, max = CARD_EXCERPT): string {
  if (body.length <= max) return body;
  let cut = max;
  if (!/\s/.test(body[cut])) {
    let start = cut;
    while (start > 0 && !/\s/.test(body[start - 1])) start -= 1;
    if (start > 0 && body.slice(start, cut).includes('://')) cut = start;
  }
  return body.slice(0, cut) + '...';
}
