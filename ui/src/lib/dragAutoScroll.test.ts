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

import { describe, it, expect } from 'vitest';
import { edgeVelocity, startEdgeAutoScroll, EDGE_SCROLL, type Bounds } from './dragAutoScroll';

/**
 * Edge auto-scroll's speed rule and its frame loop, on a fake clock.
 *
 * The board here is 800px on screen (60..860, under a 60px header) over 5000px
 * of content, so the bands are the default 72px. Frames are driven by hand:
 * `run(t)` fires the frame callbacks queued so far with timestamp `t`, the way
 * the browser does (a callback queued during a frame waits for the next one).
 */
const B: Bounds = { top: 60, bottom: 860 };
const ZONE = EDGE_SCROLL.zone;
const MAX = EDGE_SCROLL.maxSpeed;

function frames() {
  let queue: { id: number; cb: (t: number) => void }[] = [];
  let next = 1;
  return {
    raf: (cb: (t: number) => void) => { const id = next++; queue.push({ id, cb }); return id; },
    caf: (id: number) => { queue = queue.filter(f => f.id !== id); },
    run(t: number) { const due = queue; queue = []; due.forEach(f => f.cb(t)); },
    get pending() { return queue.length; },
  };
}

function scroller(max = 4200, start = 1000) {
  let top = start;
  return {
    get scrollTop() { return top; },
    set scrollTop(v: number) { top = Math.max(0, Math.min(max, Math.round(v))); },
  };
}

/** A drag in progress: the loop, its clock, its scroller and what it reported. */
function drag(startY: number, opts: { max?: number; start?: number; bounds?: Bounds } = {}) {
  const f = frames();
  const s = scroller(opts.max, opts.start);
  const calls: number[] = [];
  const bounds = opts.bounds ?? B;
  const auto = startEdgeAutoScroll({
    scroller: s, bounds: () => bounds, startY, onScroll: d => calls.push(d), raf: f.raf, caf: f.caf,
  });
  let t = 1000;
  /** Run frames at `hz` for `ms`; returns how far the list moved. */
  const runFor = (ms: number, hz = 60) => {
    const before = s.scrollTop;
    const end = t + ms;
    while (t < end) { t += 1000 / hz; f.run(t); }
    return s.scrollTop - before;
  };
  /** A gap with no frames (a stalled or backgrounded page). */
  const pause = (ms: number) => { t += ms; };
  return { auto, s, f, calls, runFor, pause };
}

describe('edgeVelocity: how fast, by where the pointer is', () => {
  it('is still between the bands', () => {
    for (const y of [B.top + ZONE + 1, 300, 460, B.bottom - ZONE - 1]) expect(edgeVelocity(y, B)).toBe(0);
  });

  it('scrolls down in the bottom band and up in the top one, mirror images', () => {
    for (const d of [1, 18, 36, 54, 72]) {
      const down = edgeVelocity(B.bottom - ZONE + d, B);
      const up = edgeVelocity(B.top + ZONE - d, B);
      expect(down).toBeGreaterThan(0);
      expect(up).toBeCloseTo(-down, 6);
    }
  });

  it('is slow at the band\'s inner edge and grows, squared, to full speed at the edge', () => {
    const at = (d: number) => edgeVelocity(B.bottom - ZONE + d, B);
    expect(at(1)).toBeLessThan(MAX * 0.001);
    expect(at(ZONE / 2)).toBeCloseTo(MAX / 4, 6);
    expect(at(ZONE)).toBeCloseTo(MAX, 6);
    const samples = [4, 12, 24, 36, 48, 60, 70].map(at);
    samples.slice(1).forEach((v, i) => expect(v).toBeGreaterThan(samples[i]));
  });

  it('holds full speed past the edge: a finger on the system bar, a mouse over the header', () => {
    expect(edgeVelocity(B.bottom + 40, B)).toBeCloseTo(MAX, 6);
    expect(edgeVelocity(B.top - 40, B)).toBeCloseTo(-MAX, 6);
  });

  it('keeps each band to a quarter of a short area, so the middle stays still', () => {
    const short: Bounds = { top: 0, bottom: 200 }; // bands 50px
    expect(edgeVelocity(55, short)).toBe(0);
    expect(edgeVelocity(145, short)).toBe(0);
    expect(edgeVelocity(10, short)).toBeLessThan(0);
    expect(edgeVelocity(190, short)).toBeGreaterThan(0);
    expect(edgeVelocity(100, { top: 100, bottom: 100 })).toBe(0);
  });
});

describe('the scroll loop', () => {
  it('scrolls down while the pointer is held in the bottom band, and says so each step', () => {
    const d = drag(400);
    d.auto.move(B.bottom - 5);
    expect(d.runFor(1000)).toBeGreaterThan(500);
    expect(d.calls.length).toBeGreaterThan(30);
    expect(new Set(d.calls)).toEqual(new Set([1]));
  });

  it('scrolls up in the top band, and stops at the top of the list', () => {
    const d = drag(400, { start: 300 });
    d.auto.move(B.top + 5);
    expect(d.runFor(3000)).toBe(-300);
    expect(d.s.scrollTop).toBe(0);
    expect(new Set(d.calls)).toEqual(new Set([-1]));
    const reports = d.calls.length;
    d.runFor(500);
    expect(d.calls.length).toBe(reports);
    expect(d.f.pending).toBe(0);
  });

  it('stops at the end of the list and runs no more frames there', () => {
    const d = drag(400, { max: 1300, start: 1000 });
    d.auto.move(B.bottom);
    d.runFor(2000);
    expect(d.s.scrollTop).toBe(1300);
    expect(d.f.pending).toBe(0);
  });

  it('starts from standstill: the first 100ms cover far less than a later 100ms', () => {
    const d = drag(400);
    d.auto.move(B.bottom);
    const first = d.runFor(100);
    d.runFor(400);
    const later = d.runFor(100);
    expect(first).toBeLessThan(later * 0.4);
    expect(later).toBeGreaterThan(MAX * 0.1 * 0.9);
  });

  it('reaches the speed for its depth once the ramp is done', () => {
    for (const depth of [0.5, 1]) {
      const d = drag(400);
      d.auto.move(B.bottom - ZONE + depth * ZONE);
      d.runFor(EDGE_SCROLL.rampMs + 100);
      const perSecond = d.runFor(1000);
      expect(perSecond).toBeGreaterThan(MAX * depth * depth * 0.97);
      expect(perSecond).toBeLessThan(MAX * depth * depth * 1.03);
    }
  });

  it('moves as far at 120Hz as at 60Hz', () => {
    const at = (hz: number) => {
      const d = drag(400);
      d.auto.move(B.bottom - 20);
      return d.runFor(1500, hz);
    };
    const sixty = at(60), oneTwenty = at(120);
    expect(Math.abs(sixty - oneTwenty) / sixty).toBeLessThan(0.03);
  });

  it('does not jump after a stalled frame', () => {
    const d = drag(400);
    d.auto.move(B.bottom);
    d.runFor(600);
    d.pause(800);
    const step = d.runFor(1);
    expect(step).toBeLessThanOrEqual(Math.ceil(MAX * EDGE_SCROLL.maxFrameMs / 1000));
  });

  it('creeps rather than stalls just inside a band: fractions of a pixel add up', () => {
    const d = drag(400);
    d.auto.move(B.bottom - ZONE + 6); // about 8px a second
    const moved = d.runFor(3000);
    expect(moved).toBeGreaterThan(10);
    expect(moved).toBeLessThan(40);
  });

  it('stops within a frame of the pointer leaving the band, and idles there', () => {
    const d = drag(400);
    d.auto.move(B.bottom);
    d.runFor(500);
    d.auto.move(450);
    d.runFor(17);
    expect(d.runFor(500)).toBe(0);
    expect(d.f.pending).toBe(0);
  });

  it('ramps from standstill again after leaving and coming back', () => {
    const d = drag(400);
    d.auto.move(B.bottom);
    d.runFor(800);
    d.auto.move(450);
    d.runFor(100);
    d.auto.move(B.bottom);
    const first = d.runFor(100);
    expect(first).toBeLessThan(MAX * 0.1 * 0.4);
  });

  it('runs no frames while the pointer moves about between the bands', () => {
    const d = drag(400);
    for (const y of [300, 500, 200, 700]) d.auto.move(y);
    expect(d.f.pending).toBe(0);
  });

  it('after stop, nothing: no frame, no scroll, no report', () => {
    const d = drag(400);
    d.auto.move(B.bottom);
    d.runFor(300);
    d.auto.stop();
    const at = d.s.scrollTop, reports = d.calls.length;
    d.auto.move(B.bottom);
    d.runFor(500);
    expect(d.s.scrollTop).toBe(at);
    expect(d.calls.length).toBe(reports);
    expect(d.f.pending).toBe(0);
    d.auto.stop();
  });
});

describe('a card picked up inside a band', () => {
  const inBand = B.bottom - 30;

  it('does not move the list while it is held still, or carried sideways', () => {
    const d = drag(inBand);
    d.auto.move(inBand);
    d.auto.move(inBand + 3);
    expect(d.runFor(800)).toBe(0);
  });

  it('does not move the list when carried UP, away from the edge', () => {
    const d = drag(inBand);
    for (const y of [inBand - 4, inBand - 9, inBand - 14]) { d.auto.move(y); d.runFor(100); }
    expect(d.s.scrollTop).toBe(1000);
  });

  it('scrolls once it is pushed toward the edge', () => {
    const d = drag(inBand);
    d.auto.move(inBand + EDGE_SCROLL.armPx);
    expect(d.runFor(800)).toBeGreaterThan(50);
  });

  it('scrolls when it leaves the band and comes back', () => {
    const d = drag(inBand);
    d.auto.move(450);
    d.auto.move(inBand);
    expect(d.runFor(800)).toBeGreaterThan(50);
  });

  it('the same holds at the top', () => {
    const top = B.top + 30;
    const held = drag(top);
    held.auto.move(top + 5);
    expect(held.runFor(800)).toBe(0);
    const pushed = drag(top);
    pushed.auto.move(top - EDGE_SCROLL.armPx);
    expect(pushed.runFor(800)).toBeLessThan(-50);
  });
});
