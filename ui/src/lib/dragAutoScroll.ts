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
 * Scroll the board while a dragged card is held near its top or bottom edge.
 *
 * Without it a card can only go where the screen already shows: a touch drag
 * locks the page (NotesView's touchScrollBlocker), and in the one-column list a
 * phone shows two or three cards. With it, holding the card in a band along
 * either edge scrolls that way, faster the closer the pointer is to the edge.
 *
 * ## The rules, and why
 *
 * - Speed by depth into the band, squared: slow at the band's inner edge for
 *   placing a card precisely (about 190px/s 40% in), full speed at the edge
 *   and beyond it (a finger on the system bar, a mouse over the header).
 *   `maxSpeed` crosses a phone screen in well under a second, which a long
 *   list needs, while the squared curve keeps the start of the band slow.
 * - A ramp from standstill, so a pointer that lands deep in a band, in a fast
 *   flick, does not start at full speed on the first frame.
 * - Arming. A card picked up inside a band (the last row on a phone) must not
 *   set the list moving under the finger that only meant to lift it, nor when
 *   that finger then moves the card up and away from the edge. So a drag that
 *   starts in a band scrolls only once the pointer has pushed `armPx` further
 *   toward that edge, or has left the band and come back.
 * - Time, not frames: the distance per frame comes from the time between
 *   frames, so a 120Hz screen scrolls as fast as a 60Hz one, and a stalled
 *   frame is capped (`maxFrameMs`) instead of jumping the list.
 * - Idle when nothing would move: out of the bands, or at the end of the list,
 *   no frames run until the pointer moves again.
 *
 * Every step that moved the list calls `onScroll(direction)`, which is where
 * NotesView re-runs the drop-target search: the pointer is standing still, so
 * no pointermove would.
 */

export interface EdgeScrollConfig {
  /** Height of the band along each edge, CSS px (at most a quarter of the area). */
  zone: number;
  /** Speed at the edge itself and beyond it, px per second. */
  maxSpeed: number;
  /** Time from standstill to the full speed for the depth, ms. */
  rampMs: number;
  /** How far a drag that starts in a band must push toward its edge to scroll. */
  armPx: number;
  /** The most time one frame may account for, ms. */
  maxFrameMs: number;
}

export const EDGE_SCROLL: EdgeScrollConfig = {
  zone: 72,
  maxSpeed: 1200,
  rampMs: 300,
  armPx: 10,
  maxFrameMs: 50,
};

/** The scroll area on screen, in viewport px. */
export interface Bounds { top: number; bottom: number }

type Band = 'top' | 'bottom' | null;

const bandHeight = (b: Bounds, cfg: EdgeScrollConfig) =>
  Math.max(0, Math.min(cfg.zone, (b.bottom - b.top) / 4));

function bandOf(y: number, b: Bounds, cfg: EdgeScrollConfig): Band {
  const zone = bandHeight(b, cfg);
  if (zone <= 0) return null;
  if (y < b.top + zone) return 'top';
  if (y > b.bottom - zone) return 'bottom';
  return null;
}

/**
 * Scroll velocity for a pointer at viewport `y`, in px per second: negative
 * scrolls up, positive down, 0 outside both bands. Depth is clamped at the
 * edge, so a pointer past it scrolls at `maxSpeed`.
 */
export function edgeVelocity(y: number, b: Bounds, cfg: EdgeScrollConfig = EDGE_SCROLL): number {
  const zone = bandHeight(b, cfg);
  if (zone <= 0) return 0;
  const intoTop = b.top + zone - y;
  const intoBottom = y - (b.bottom - zone);
  const curve = (into: number) => {
    const depth = Math.min(1, into / zone);
    return cfg.maxSpeed * depth * depth;
  };
  if (intoTop > 0) return -curve(intoTop);
  if (intoBottom > 0) return curve(intoBottom);
  return 0;
}

/** What gets scrolled: `.keep-main` in the app, a plain object in tests. */
export interface ScrollTarget { scrollTop: number }

export interface EdgeAutoScrollOptions {
  scroller: ScrollTarget;
  /** Where the scroll area is on screen, read fresh each frame. */
  bounds: () => Bounds;
  /** Pointer y when the drag began. */
  startY: number;
  /** After every step that moved the list: 1 = down, -1 = up. */
  onScroll: (direction: 1 | -1) => void;
  config?: Partial<EdgeScrollConfig>;
  raf?: (cb: (t: number) => void) => number;
  caf?: (id: number) => void;
}

export interface EdgeAutoScroll {
  /** The pointer is now at viewport `y`. */
  move(y: number): void;
  /** The drag is over. Idempotent; nothing runs after it. */
  stop(): void;
}

export function startEdgeAutoScroll(opts: EdgeAutoScrollOptions): EdgeAutoScroll {
  const cfg: EdgeScrollConfig = { ...EDGE_SCROLL, ...opts.config };
  const raf = opts.raf ?? ((cb: (t: number) => void) => requestAnimationFrame(cb));
  const caf = opts.caf ?? ((id: number) => cancelAnimationFrame(id));

  let y = opts.startY;
  const startBand = bandOf(opts.startY, opts.bounds(), cfg);
  let armed = startBand === null;
  let frame = 0;
  let stopped = false;
  /** When the current run of scrolling frames began, for the ramp. */
  let since: number | null = null;
  /** The previous frame's time, for its share of the distance. */
  let last: number | null = null;
  /** Distance owed but not yet applied: scrollTop moves in whole px. */
  let carry = 0;

  const velocity = () => (armed ? edgeVelocity(y, opts.bounds(), cfg) : 0);
  const idle = () => { since = null; last = null; carry = 0; };

  const tick = (t: number) => {
    frame = 0;
    if (stopped) return;
    const v = velocity();
    if (v === 0) { idle(); return; }
    if (since === null) since = t;
    const dt = last === null ? 0 : Math.min(Math.max(0, t - last), cfg.maxFrameMs);
    last = t;
    const ramp = cfg.rampMs > 0 ? Math.min(1, (t - since) / cfg.rampMs) : 1;
    carry += (v * ramp * dt) / 1000;
    const step = Math.trunc(carry);
    if (step !== 0) {
      carry -= step;
      const before = opts.scroller.scrollTop;
      opts.scroller.scrollTop = before + step;
      if (opts.scroller.scrollTop === before) {
        // The end of the list in this direction. Nothing to do until the
        // pointer moves again (which may be into the other band).
        idle();
        return;
      }
      opts.onScroll(step > 0 ? 1 : -1);
      if (stopped) return;
    }
    frame = raf(tick);
  };

  return {
    move(nextY: number) {
      if (stopped) return;
      y = nextY;
      if (!armed) {
        const band = bandOf(nextY, opts.bounds(), cfg);
        if (band !== startBand) armed = true;
        else if (band === 'bottom' && nextY - opts.startY >= cfg.armPx) armed = true;
        else if (band === 'top' && opts.startY - nextY >= cfg.armPx) armed = true;
      }
      if (!frame && velocity() !== 0) frame = raf(tick);
    },
    stop() {
      stopped = true;
      if (frame) caf(frame);
      frame = 0;
    },
  };
}

/**
 * The element that scrolls `el`: the nearest ancestor whose overflow-y scrolls
 * (`.keep-main` in the app), else the document's scrolling element. Chosen by
 * style, not by whether it overflows right now, so a list that grows during the
 * drag still scrolls.
 */
export function scrollParentOf(el: Element): HTMLElement {
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY;
    if (o === 'auto' || o === 'scroll' || o === 'overlay') return p;
  }
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement;
}

/** The part of `scroller` that is on screen: the edges of the bands. */
export function visibleBounds(scroller: Element): Bounds {
  const r = scroller.getBoundingClientRect();
  return { top: Math.max(r.top, 0), bottom: Math.min(r.bottom, window.innerHeight) };
}
