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

import { describe, expect, it } from 'vitest';
import { nextStop, sideOf, startPagedEdgeScroll, PAGED } from './pagedScroll';

/** A clock the test moves by hand, and a scroller that jumps to where it is sent. */
function rig(startX = 200, stops = [0, 357, 714, 1044]) {
  let now = 0;
  const timers: { at: number; fn: () => void; id: number }[] = [];
  let next = 1;
  const scroller = { left: 0, gone: [] as number[] };
  const paged = startPagedEdgeScroll({
    stops: () => stops,
    position: () => scroller.left,
    go: (to) => { scroller.left = to; scroller.gone.push(to); },
    bounds: () => ({ left: 0, right: 411 }),
    startX,
    setTimer: (fn, ms) => { const id = next++; timers.push({ at: now + ms, fn, id }); return id; },
    clearTimer: (id) => { const i = timers.findIndex(t => t.id === id); if (i >= 0) timers.splice(i, 1); },
  });
  const wait = (ms: number) => {
    const until = now + ms;
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      const t = timers[0];
      if (!t || t.at > until) break;
      timers.shift();
      now = t.at;
      t.fn();
    }
    now = until;
  };
  return { paged, scroller, wait };
}

describe('sideOf', () => {
  it('names the band a point is in', () => {
    const b = { left: 0, right: 411 };
    expect(sideOf(400, b)).toBe(1);
    expect(sideOf(10, b)).toBe(-1);
    expect(sideOf(200, b)).toBe(0);
  });
  it('keeps the bands to a quarter of a narrow area each', () => {
    expect(sideOf(30, { left: 0, right: 100 })).toBe(0);
    expect(sideOf(20, { left: 0, right: 100 })).toBe(-1);
    expect(sideOf(5, { left: 0, right: 0 })).toBe(0);
  });
});

describe('nextStop', () => {
  const stops = [0, 357, 714, 1044];
  it('goes one stop either way, and no further than the ends', () => {
    expect(nextStop(stops, 0, 1)).toBe(357);
    expect(nextStop(stops, 357, 1)).toBe(714);
    expect(nextStop(stops, 1044, 1)).toBeNull();
    expect(nextStop(stops, 714, -1)).toBe(357);
    expect(nextStop(stops, 0, -1)).toBeNull();
  });
  it('from between two stops, goes to the next one that way', () => {
    expect(nextStop(stops, 500, 1)).toBe(714);
    expect(nextStop(stops, 500, -1)).toBe(357);
  });
});

describe('startPagedEdgeScroll', () => {
  it('brings in one column after a moment at the side, then one more a while later', () => {
    const { paged, scroller, wait } = rig();
    paged.move(405);
    wait(PAGED.firstMs - 1);
    expect(scroller.gone).toEqual([]);
    wait(1);
    expect(scroller.gone).toEqual([357]);
    wait(PAGED.everyMs - 1);
    expect(scroller.gone).toEqual([357]);
    wait(1);
    expect(scroller.gone).toEqual([357, 714]);
  });

  it('brushing past a side does nothing', () => {
    const { paged, scroller, wait } = rig();
    paged.move(405);
    wait(100);
    paged.move(200);
    wait(2000);
    expect(scroller.gone).toEqual([]);
  });

  it('stops paging when the pointer comes back, and pages the other way from the other side', () => {
    const { paged, scroller, wait } = rig();
    paged.move(405);
    wait(PAGED.firstMs);
    paged.move(200);
    wait(2000);
    expect(scroller.gone).toEqual([357]);
    paged.move(5);
    wait(PAGED.firstMs);
    expect(scroller.gone).toEqual([357, 0]);
    wait(5000);
    expect(scroller.gone).toEqual([357, 0]);
  });

  it('moving within the band does not start the wait again', () => {
    const { paged, scroller, wait } = rig();
    paged.move(400);
    wait(200);
    paged.move(405);
    wait(50);
    expect(scroller.gone).toEqual([357]);
  });

  it('a drag that starts in a band pages once it pushes on toward that side', () => {
    const { paged, scroller, wait } = rig(395);
    paged.move(398);
    wait(2000);
    expect(scroller.gone).toEqual([]);
    paged.move(395 + PAGED.armPx);
    wait(PAGED.firstMs);
    expect(scroller.gone).toEqual([357]);
  });

  it('a drag that starts in a band and leaves it pages when it comes back', () => {
    const { paged, scroller, wait } = rig(395);
    paged.move(200);
    paged.move(396);
    wait(PAGED.firstMs);
    expect(scroller.gone).toEqual([357]);
  });

  it('nothing runs after stop', () => {
    const { paged, scroller, wait } = rig();
    paged.move(405);
    paged.stop();
    wait(5000);
    paged.move(5);
    wait(5000);
    expect(scroller.gone).toEqual([]);
  });

  it('waits at the end', () => {
    const { paged, scroller, wait } = rig(200, [0, 357]);
    paged.move(405);
    wait(5000);
    expect(scroller.gone).toEqual([357]);
  });
});
