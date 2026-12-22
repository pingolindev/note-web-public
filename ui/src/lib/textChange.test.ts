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
import { smallestChange } from './textChange';

const apply = (now: string, c: ReturnType<typeof smallestChange>) =>
  c ? now.slice(0, c.from) + c.insert + now.slice(c.to) : now;

describe('smallestChange', () => {
  it('nothing for the same text', () => {
    expect(smallestChange('same', 'same')).toBeNull();
  });

  it('only the middle that differs', () => {
    expect(smallestChange('base X fromOwner', 'base X fromOwner offline')).toEqual({ from: 16, to: 16, insert: ' offline' });
    expect(smallestChange('one two three', 'one 2 three')).toEqual({ from: 4, to: 7, insert: '2' });
    expect(smallestChange('abcabc', 'abc')).toEqual({ from: 3, to: 6, insert: '' });
  });

  it('never splits an emoji', () => {
    for (const [now, target] of [['a😀b', 'a😃b'], ['😀', '😃'], ['x😀', 'x😃y'], ['😀x', '😃x']]) {
      const c = smallestChange(now, target)!;
      expect(apply(now, c)).toBe(target);
      const removed = now.slice(c.from, c.to);
      expect(removed.length === 0 || !/^[\udc00-\udfff]|[\ud800-\udbff]$/.test(removed)).toBe(true);
      expect(/^[\udc00-\udfff]|[\ud800-\udbff]$/.test(c.insert)).toBe(false);
    }
  });

  it('always yields the target', () => {
    const texts = ['', 'a', 'ab', 'ba', 'aaa', 'abcabc', 'line one\nline two', 'line one\nline 2', '😀😀', 'x😀😀x'];
    for (const now of texts) for (const target of texts) expect(apply(now, smallestChange(now, target))).toBe(target);
  });
});
