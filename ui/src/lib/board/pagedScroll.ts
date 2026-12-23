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
 * Edge scrolling for a card dragged across a board on a phone, where one
 * column fills the screen: holding the card at a side brings the next column
 * in, a whole column at a time, as a swipe does there (index.css). The grid's
 * continuous edge scroll (lib/dragAutoScroll) passes a column too quickly on
 * a phone to stop in the one next to it.
 */
import type { EdgeAutoScroll } from '../dragAutoScroll';

export const PAGED = {
  /** Band along each side, CSS px (at most a quarter of the area). */
  zone: 48,
  /** Time in a band before the first column comes, ms: brushing past a side does nothing. */
  firstMs: 250,
  /** Time between columns while the pointer stays in the band, ms. */
  everyMs: 800,
  /** How far a drag that starts in a band must push toward its side before it pages. */
  armPx: 10,
};

export interface Sides {
  left: number;
  right: number;
}

/** Which band `x` is in: 1 the right one, -1 the left one, 0 neither. */
export function sideOf(x: number, b: Sides, zone: number = PAGED.zone): 0 | 1 | -1 {
  const z = Math.max(0, Math.min(zone, (b.right - b.left) / 4));
  if (z <= 0) return 0;
  if (x > b.right - z) return 1;
  if (x < b.left + z) return -1;
  return 0;
}

/** The first stop past `at` going `side`, or null at the end. */
export function nextStop(stops: readonly number[], at: number, side: 1 | -1): number | null {
  if (side > 0) {
    for (const s of stops) if (s > at + 1) return s;
    return null;
  }
  for (let i = stops.length - 1; i >= 0; i--) if (stops[i] < at - 1) return stops[i];
  return null;
}

export interface PagedScrollOptions {
  /** Where the scroller may stand, one stop a column, in order. */
  stops: () => number[];
  /** Where it stands now. */
  position: () => number;
  /** Go to a stop. */
  go: (to: number) => void;
  /** The scroll area's sides on screen, viewport px. */
  bounds: () => Sides;
  /** Where the drag started, viewport x. */
  startX: number;
  config?: Partial<typeof PAGED>;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (id: unknown) => void;
}

export function startPagedEdgeScroll(opts: PagedScrollOptions): EdgeAutoScroll {
  const cfg = { ...PAGED, ...opts.config };
  const setTimer = opts.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer = opts.clearTimer ?? ((id: unknown) => clearTimeout(id as ReturnType<typeof setTimeout>));
  // A drag that starts in a band (a card picked up near a side) pages only
  // once it pushes on toward that side, or has left the band.
  const startSide = sideOf(opts.startX, opts.bounds(), cfg.zone);
  let armed = startSide === 0;
  let side: 0 | 1 | -1 = 0;
  let timer: unknown = null;
  let stopped = false;
  const clear = () => {
    if (timer !== null) clearTimer(timer);
    timer = null;
  };
  const page = () => {
    timer = null;
    if (stopped || side === 0) return;
    const to = nextStop(opts.stops(), opts.position(), side);
    if (to === null) return;
    opts.go(to);
    timer = setTimer(page, cfg.everyMs);
  };
  return {
    move(x: number) {
      if (stopped) return;
      const now = sideOf(x, opts.bounds(), cfg.zone);
      if (!armed) {
        if (now !== startSide || (x - opts.startX) * startSide >= cfg.armPx) armed = true;
        else return;
      }
      if (now === side) return;
      side = now;
      clear();
      if (side !== 0) timer = setTimer(page, cfg.firstMs);
    },
    stop() {
      stopped = true;
      clear();
    },
  };
}
