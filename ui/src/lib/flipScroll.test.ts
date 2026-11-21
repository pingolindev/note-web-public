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
import { readFileSync } from 'fs';
import { join } from 'path';
import { flipDelta, slideCrossesView } from './flip';

/**
 * A card's slide starts from where it was in the content, however far the board
 * scrolled between the capture and the play.
 *
 * Edge auto-scroll moves the board on every frame of a drag, and a mouse wheel
 * can move it mid-drag. Computed from viewport positions alone, every card that
 * moved would begin its slide off by exactly the distance scrolled: a jump on
 * the first frame, the size of one frame's scroll or of a whole wheel notch.
 */
const FLIP = readFileSync(join(__dirname, 'flip.ts'), 'utf-8');

describe('flipDelta', () => {
  it('is the plain difference when nothing scrolled', () => {
    expect(flipDelta({ left: 10, top: 500 }, { x: 0, y: 900 }, { left: 306, top: 200 }, { x: 0, y: 900 }))
      .toEqual({ dx: -296, dy: 300 });
  });

  it('is zero for a card that only scrolled with the board', () => {
    // 120px of scroll moves the card 120px up the screen and nowhere in the content.
    expect(flipDelta({ left: 16, top: 500 }, { x: 0, y: 1000 }, { left: 16, top: 380 }, { x: 0, y: 1120 }))
      .toEqual({ dx: 0, dy: 0 });
  });

  it('is exactly the card\'s own move when the board also scrolled', () => {
    // The card moved 300px down the content; the board scrolled 120px down.
    // On screen that is +180px; the slide must still cover the full 300.
    const d = flipDelta({ left: 16, top: 500 }, { x: 0, y: 1000 }, { left: 16, top: 680 }, { x: 0, y: 1120 });
    expect(d).toEqual({ dx: 0, dy: -300 });
  });

  it('works the same sideways', () => {
    expect(flipDelta({ left: 300, top: 0 }, { x: 40, y: 0 }, { left: 260, top: 0 }, { x: 80, y: 0 }))
      .toEqual({ dx: 0, dy: 0 });
  });
});

describe('slideCrossesView: only slides someone can see are started', () => {
  // A 900px screen, 200px cards, the default 100px margin.
  it('a card that ends on screen slides', () => {
    expect(slideCrossesView(300, 200, 250, 900)).toBe(true);
  });

  it('a card that starts on screen and ends below it slides', () => {
    expect(slideCrossesView(1400, 200, -800, 900)).toBe(true);
  });

  it('a card that crosses the whole screen on the way slides', () => {
    expect(slideCrossesView(1500, 200, -2000, 900)).toBe(true);
  });

  it('a card off the bottom, before and after, does not', () => {
    expect(slideCrossesView(1400, 200, 300, 900)).toBe(false);
  });

  it('a card off the top, before and after, does not', () => {
    expect(slideCrossesView(-900, 200, -400, 900)).toBe(false);
  });

  it('the margin counts as on screen', () => {
    expect(slideCrossesView(950, 200, 0.5 + 0, 900)).toBe(true);
    expect(slideCrossesView(1001, 200, 0, 900)).toBe(false);
    expect(slideCrossesView(-299, 200, 0, 900)).toBe(true);
    expect(slideCrossesView(-301, 200, 0, 900)).toBe(false);
  });
});

describe('captureCardRects and playSlide use it', () => {
  it('playSlide skips an unseen slide only AFTER cancelling the old one', () => {
    // The cancel must still run: a card left sliding toward a slot it no
    // longer has would land in the wrong place.
    const cancel = FLIP.indexOf('anim.cancel();');
    const skip = FLIP.indexOf('if (!slideCrossesView(newRect.top, newRect.height, dy, window.innerHeight)) return;');
    const start = FLIP.indexOf('const anim = c.animate(');
    expect(cancel).toBeGreaterThan(-1);
    expect(skip).toBeGreaterThan(cancel);
    expect(start).toBeGreaterThan(skip);
  });

  it('the capture records each card\'s scroll offset beside its rect', () => {
    expect(FLIP).toMatch(/rect: c\.getBoundingClientRect\(\),\s*scroll: scrollOffsetOf\(c, scrolls\),/);
  });

  it('the play measures the offset NOW and compares in content coordinates', () => {
    expect(FLIP).toMatch(/flipDelta\(old\.rect, old\.scroll, newRect, scrollOffsetOf\(c, scrolls\)\)/);
    // The old viewport-only arithmetic must not come back beside it.
    expect(FLIP).not.toMatch(/old\.rect\.top - newRect\.top/);
  });

  it('the offset sums every scrolling ancestor and the page', () => {
    expect(FLIP).toMatch(/x \+= p\.scrollLeft;\s*y \+= p\.scrollTop;/);
    expect(FLIP).toMatch(/let x = window\.scrollX;\s*let y = window\.scrollY;/);
  });
});
