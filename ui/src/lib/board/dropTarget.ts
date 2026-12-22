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
 * Where a dragged card would land, from where the pointer is: the column
 * under it (or the nearest one, so a pointer in the gap between two columns
 * or past the last still has a place) and the slot among that column's other
 * cards (the ones whose middle is above the pointer come first).
 */

export interface Span { start: number; end: number }

/** The index of the span holding `at`, or of the nearest one; -1 when there is none. */
export function nearestSpan(at: number, spans: readonly Span[]): number {
  let best = -1;
  let bestDistance = Infinity;
  spans.forEach((s, i) => {
    const distance = at < s.start ? s.start - at : at > s.end ? at - s.end : 0;
    if (distance < bestDistance) {
      best = i;
      bestDistance = distance;
    }
  });
  return best;
}

/** How many of the cards (top to bottom) come before a card dropped at `y`. */
export function slotAt(y: number, cards: readonly Span[]): number {
  let slot = 0;
  for (const c of cards) {
    if ((c.start + c.end) / 2 < y) slot++;
  }
  return slot;
}

/**
 * The column and index for a keyboard move: up and down within the column,
 * left and right into the neighbouring column at the same height (or its
 * end). Null when the card is already at that edge.
 */
export function keyboardTarget(
  columns: readonly { id: string; count: number }[],
  from: { column: string; index: number },
  key: 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight',
): { column: string; index: number } | null {
  const ci = columns.findIndex(c => c.id === from.column);
  if (ci < 0) return null;
  const count = columns[ci].count;
  switch (key) {
    case 'ArrowUp':
      return from.index > 0 ? { column: from.column, index: from.index - 1 } : null;
    case 'ArrowDown':
      return from.index < count - 1 ? { column: from.column, index: from.index + 1 } : null;
    case 'ArrowLeft':
    case 'ArrowRight': {
      const next = columns[ci + (key === 'ArrowLeft' ? -1 : 1)];
      if (!next) return null;
      return { column: next.id, index: Math.min(from.index, next.count) };
    }
  }
}
