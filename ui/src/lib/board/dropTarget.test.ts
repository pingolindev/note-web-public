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
import { keyboardTarget, nearestSpan, slotAt } from './dropTarget';

describe('nearestSpan', () => {
  const columns = [{ start: 20, end: 292 }, { start: 304, end: 576 }];
  it('is the column under the pointer, or the nearest across a gap or past the ends', () => {
    expect(nearestSpan(100, columns)).toBe(0);
    expect(nearestSpan(400, columns)).toBe(1);
    expect(nearestSpan(295, columns)).toBe(0);
    expect(nearestSpan(301, columns)).toBe(1);
    expect(nearestSpan(0, columns)).toBe(0);
    expect(nearestSpan(2000, columns)).toBe(1);
    expect(nearestSpan(10, [])).toBe(-1);
  });
});

describe('slotAt', () => {
  const cards = [{ start: 0, end: 40 }, { start: 48, end: 120 }, { start: 128, end: 168 }];
  it('counts the cards whose middle is above the pointer', () => {
    expect(slotAt(-5, cards)).toBe(0);
    expect(slotAt(19, cards)).toBe(0);
    expect(slotAt(21, cards)).toBe(1);
    expect(slotAt(90, cards)).toBe(2);
    expect(slotAt(500, cards)).toBe(3);
    expect(slotAt(10, [])).toBe(0);
  });
});

describe('keyboardTarget', () => {
  const columns = [{ id: 'a', count: 3 }, { id: 'b', count: 1 }, { id: 'c', count: 0 }];
  it('moves within a column and across to the same height, and stops at the edges', () => {
    expect(keyboardTarget(columns, { column: 'a', index: 1 }, 'ArrowUp')).toEqual({ column: 'a', index: 0 });
    expect(keyboardTarget(columns, { column: 'a', index: 0 }, 'ArrowUp')).toBeNull();
    expect(keyboardTarget(columns, { column: 'a', index: 1 }, 'ArrowDown')).toEqual({ column: 'a', index: 2 });
    expect(keyboardTarget(columns, { column: 'a', index: 2 }, 'ArrowDown')).toBeNull();
    expect(keyboardTarget(columns, { column: 'a', index: 2 }, 'ArrowRight')).toEqual({ column: 'b', index: 1 });
    expect(keyboardTarget(columns, { column: 'b', index: 0 }, 'ArrowRight')).toEqual({ column: 'c', index: 0 });
    expect(keyboardTarget(columns, { column: 'a', index: 0 }, 'ArrowLeft')).toBeNull();
    expect(keyboardTarget(columns, { column: 'c', index: 0 }, 'ArrowRight')).toBeNull();
    expect(keyboardTarget(columns, { column: 'x', index: 0 }, 'ArrowRight')).toBeNull();
  });
});
