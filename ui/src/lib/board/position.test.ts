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
import { bySpot, isKey, keyBetween, MAX_KEY_LENGTH, spreadKeys } from './position';

/** A small deterministic generator, so a failure names the seed that made it. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

describe('keyBetween', () => {
  it('starts in the middle and keeps order at both ends', () => {
    expect(keyBetween(null, null)).toBe('V');
    const a = keyBetween('V', null)!;
    const b = keyBetween(null, 'V')!;
    expect(b < 'V' && 'V' < a).toBe(true);
    expect([a, b].every(isKey)).toBe(true);
  });

  it('appending grows a key by one digit only every few dozen cards', () => {
    let last: string | null = null;
    const keys: string[] = [];
    for (let i = 0; i < 1000; i++) {
      const k: string = keyBetween(last, null)!;
      expect(k).not.toBeNull();
      if (last !== null) expect(last < k).toBe(true);
      keys.push(k);
      last = k;
    }
    expect(Math.max(...keys.map(k => k.length))).toBeLessThanOrEqual(34);
  });

  it('prepending does the same downward, through the low digits', () => {
    let first: string | null = null;
    for (let i = 0; i < 500; i++) {
      const k: string = keyBetween(null, first)!;
      expect(isKey(k), `${k} after ${first}`).toBe(true);
      if (first !== null) expect(k < first).toBe(true);
      first = k;
    }
  });

  it('a key between two neighbours sits strictly between them, whatever the order of inserts', () => {
    for (let seed = 1; seed <= 25; seed++) {
      const random = rng(seed);
      const keys: string[] = [];
      for (let i = 0; i < 300; i++) {
        const at = Math.floor(random() * (keys.length + 1));
        const k = keyBetween(keys[at - 1] ?? null, keys[at] ?? null);
        if (k === null) {
          // Only a gap that cannot be split any more says so.
          expect((keys[at - 1] ?? '').length >= MAX_KEY_LENGTH - 2 || (keys[at] ?? '').length >= MAX_KEY_LENGTH - 2).toBe(true);
          continue;
        }
        expect(isKey(k)).toBe(true);
        if (at > 0) expect(keys[at - 1] < k, `seed ${seed}`).toBe(true);
        if (at < keys.length) expect(k < keys[at], `seed ${seed}`).toBe(true);
        keys.splice(at, 0, k);
      }
      expect([...keys].sort()).toEqual(keys);
    }
  });

  it('never ends a key in 0, the one form that has no key just below its own extension', () => {
    expect(keyBetween(null, '1')).toBe('0V');
    expect(keyBetween('0V', '1')).not.toMatch(/0$/);
    expect(keyBetween('V', 'V1')).toMatch(/^V0/);
  });

  it('answers null for a gap that has no inside: equal keys, wrong order, a non-key', () => {
    expect(keyBetween('V', 'V')).toBeNull();
    expect(keyBetween('W', 'V')).toBeNull();
    expect(keyBetween('V0', null)).toBeNull();
    expect(keyBetween('', null)).toBeNull();
    expect(keyBetween('a-b', null)).toBeNull();
    expect(keyBetween(null, 'x'.repeat(MAX_KEY_LENGTH + 1))).toBeNull();
  });

  it('inserting again and again right after the first card stays a valid key for long', () => {
    let right = keyBetween(null, null)!;
    const left = keyBetween(null, right)!;
    let made = 0;
    for (;;) {
      const k = keyBetween(left, right);
      if (k === null) break;
      expect(left < k && k < right).toBe(true);
      right = k;
      made++;
    }
    // About six halvings a digit, so a long run before the column has to be spread again.
    expect(made).toBeGreaterThan(300);
  });
});

describe('spreadKeys', () => {
  it('gives n ascending keys, short and spaced', () => {
    for (const n of [0, 1, 2, 7, 60, 61, 62, 100, 1000, 5000]) {
      const keys = spreadKeys(n);
      expect(keys).toHaveLength(n);
      expect(keys.every(isKey)).toBe(true);
      for (let i = 1; i < keys.length; i++) expect(keys[i - 1] < keys[i]).toBe(true);
      if (n > 0) expect(keyBetween(null, keys[0])).not.toBeNull();
      if (n > 0) expect(keyBetween(keys[n - 1], null)).not.toBeNull();
    }
    expect(Math.max(...spreadKeys(5000).map(k => k.length))).toBeLessThanOrEqual(3);
  });
});

describe('bySpot', () => {
  it('orders by key, then id, never by locale', () => {
    const items = [
      { id: 'b', pos: 'V' },
      { id: 'a', pos: 'V' },
      { id: 'c', pos: 'a' },
      { id: 'd', pos: 'Z' },
    ];
    expect([...items].sort(bySpot).map(x => x.id)).toEqual(['a', 'b', 'd', 'c']);
  });
});
