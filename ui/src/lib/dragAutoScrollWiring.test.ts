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

/**
 * How NotesView drives edge auto-scroll (lib/dragAutoScroll.ts).
 *
 * The loop itself is tested in dragAutoScroll.test.ts. What can only be read
 * here is the wiring, and each piece of it fails silently when lost:
 *
 * - a drag that ends by any route and leaves the loop running keeps scrolling
 *   the list after the card is down;
 * - a scroll step that is allowed the nearest-card fallback sends the card
 *   racing down the list, a slot per frame, because after each swap the
 *   pointer is over the card's own hole and the fallback finds its neighbour;
 * - a scroll step that may move the card against the scroll lets the re-packed
 *   grid pull it backwards under a pointer that never moved.
 *
 * The live checks drive all of this in a browser; this binds the shape.
 */
const VIEW = readFileSync(join(__dirname, '..', 'pages', 'NotesView.tsx'), 'utf-8');
const CSS = readFileSync(join(__dirname, '..', 'index.css'), 'utf-8');

/** The body of `const name = (...) => { ... };` at two-space indent. */
const body = (name: string) => {
  const i = VIEW.indexOf(`  const ${name} = `);
  expect(i, `${name} not found`).toBeGreaterThan(-1);
  return VIEW.slice(i, VIEW.indexOf('\n  };', i));
};

describe('NotesView wiring of edge auto-scroll', () => {
  it('starts at pick-up, from where the pointer was', () => {
    const activate = body('activateDrag');
    expect(activate).toMatch(/autoScroll = startEdgeAutoScroll\(\{/);
    expect(activate).toMatch(/startY: y,/);
    expect(activate).toMatch(/scrollParentOf\(sourceEl\)/);
  });

  it('every pointer move feeds it, and the pointer\'s own search keeps its fallback', () => {
    const move = body('onPointerMove');
    expect(move).toMatch(/autoScroll\?\.move\(e\.clientY\);/);
    expect(move).toMatch(/retargetAt\(e\.clientX, e\.clientY\);/);
  });

  it('a scroll step searches at the still pointer, saying which way it scrolled', () => {
    expect(body('activateDrag')).toMatch(/retargetAt\(lastPointerX, lastPointerY, direction\)/);
  });

  it('stops however the drag ends: drop, cancel, abandon, or the view going away', () => {
    expect(body('onPointerUp')).toMatch(/stopAutoScroll\(\);/);
    expect(body('onPointerCancel')).toMatch(/stopAutoScroll\(\);/);
    expect(body('abandonIntent')).toMatch(/stopAutoScroll\(\);/);
    expect(VIEW).toMatch(/onCleanup\(stopAutoScroll\);/);
  });

  it('a scroll step that finds the same card as the last one stops there', () => {
    // Same card, same still pointer: same answer. Measuring every card twice
    // on every frame of a scroll was most of the script time on a real phone.
    const retarget = body('retargetAt');
    expect(retarget).toMatch(/if \(scrolled\) \{\s*if \(cardId === lastScrollHit\) return;\s*lastScrollHit = cardId;\s*\}/);
    expect(retarget.indexOf('cardId === lastScrollHit')).toBeLessThan(retarget.indexOf('captureCardRects()'));
  });

  it('and forgets that card whenever the pointer moves, or a new drag starts', () => {
    expect(body('onPointerMove')).toMatch(/lastScrollHit = undefined;/);
    expect(body('activateDrag')).toMatch(/lastScrollHit = undefined;/);
  });

  it('a scroll step takes only the card under the pointer: no nearest-card fallback', () => {
    const retarget = body('retargetAt');
    expect(retarget).toMatch(/if \(!card && !scrolled\) \{/);
  });

  it('no scroll anchoring on the board while a card is held', () => {
    // With it, a swap at the top of the screen would shift the whole board by
    // the anchor card's move (up to 81px measured, scrolling up on a phone
    // grid). Scoped to the drag: outside one, anchoring is what keeps the
    // board still when something above changes height.
    expect(CSS).toMatch(/body\.notes-dragging \.keep-main\s*\{\s*overflow-anchor:\s*none;\s*\}/);
    expect(CSS).not.toMatch(/(^|\n)\.keep-main\s*\{[^}]*overflow-anchor/);
  });

  it('a scroll step moves the card only the way the list scrolled', () => {
    const retarget = body('retargetAt');
    expect(retarget).toMatch(/if \(scrolled\) \{[\s\S]*Math\.sign\(targetIndex - sourceIndex\) !== scrolled\) return;/);
    // ...and that check comes before anything is captured or moved.
    expect(retarget.indexOf('Math.sign(targetIndex - sourceIndex)'))
      .toBeLessThan(retarget.indexOf('captureCardRects()'));
  });
});
