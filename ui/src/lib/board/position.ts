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
 * Where a column or a card stands among its siblings: a fractional key.
 *
 * A key is a string of base-62 digits read as a fraction (".V" is about one
 * half), with no trailing "0". Keys compare as plain strings (`<`, never
 * localeCompare): the digits are in ASCII order. A move writes one key, the
 * mover's, so two people moving two cards at once never touch each other's
 * data, and nothing is ever deleted and inserted again (which is how a
 * concurrent move duplicates a card in a list).
 *
 * Two clients that put a card into the same gap at the same moment can pick
 * the same key. Readers order by (key, id), so the order is still the same
 * everywhere; there is just no key strictly between the two. `keyBetween`
 * answers null for such a gap and the caller spreads the column's keys again
 * (`spreadKeys`).
 */

export const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const BASE = DIGITS.length;
/** Longer keys come only from many inserts into one gap; past this the column is spread again. */
export const MAX_KEY_LENGTH = 64;
const KEY = /^[0-9A-Za-z]*[1-9A-Za-z]$/;

export function isKey(key: unknown): key is string {
  return typeof key === 'string' && key.length > 0 && key.length <= MAX_KEY_LENGTH && KEY.test(key);
}

const digit = (c: string): number => DIGITS.indexOf(c);

/** A key after `a`: the next digit at the first place that has one. */
function after(a: string): string {
  const d = digit(a[0]);
  if (d < BASE - 1) return DIGITS[d + 1];
  return a.length > 1 ? a[0] + after(a.slice(1)) : `${a}V`;
}

/** A key before `b`. */
function before(b: string): string {
  const d = digit(b[0]);
  if (d >= 2) return DIGITS[d - 1];
  // "0…" or "1…": go one place down. A lone "1" has room below it at "0V".
  return b.length > 1 ? b[0] + before(b.slice(1)) : '0V';
}

/** A key between `a` ('' for the start) and `b` (null for the end), a < b. */
function midpoint(a: string, b: string | null): string {
  if (b !== null) {
    let n = 0;
    while ((a[n] ?? '0') === b[n]) n++;
    if (n > 0) return b.slice(0, n) + midpoint(a.slice(n), b.slice(n));
  }
  const da = a.length > 0 ? digit(a[0]) : 0;
  const db = b !== null ? digit(b[0]) : BASE;
  if (db - da > 1) return DIGITS[Math.round((da + db) / 2)];
  if (b !== null && b.length > 1) return b[0];
  return DIGITS[da] + midpoint(a.slice(1), null);
}

/**
 * A key strictly between `a` and `b` (null: the start or the end of the
 * column). Null when there is none: `a` is not below `b` (two siblings share a
 * key), a neighbour's key is not a key, or the answer would be too long.
 */
export function keyBetween(a: string | null, b: string | null): string | null {
  if (a !== null && !isKey(a)) return null;
  if (b !== null && !isKey(b)) return null;
  if (a !== null && b !== null && !(a < b)) return null;
  let key: string;
  if (a === null && b === null) key = 'V';
  else if (b === null) key = after(a!);
  else if (a === null) key = before(b);
  else key = midpoint(a, b);
  return isKey(key) ? key : null;
}

/** `n` keys in ascending order, evenly spread, as short as they can be. */
export function spreadKeys(n: number): string[] {
  if (n <= 0) return [];
  let width = 1;
  while (BASE ** width <= n + 1) width++;
  const space = BASE ** width;
  const keys: string[] = [];
  for (let i = 1; i <= n; i++) {
    let value = Math.round((i * space) / (n + 1));
    let key = '';
    for (let w = 0; w < width; w++) {
      key = DIGITS[value % BASE] + key;
      value = Math.floor(value / BASE);
    }
    keys.push(key.replace(/0+$/, ''));
  }
  return keys;
}

/** Order two siblings: by key, then by id, so equal keys order the same everywhere. */
export function bySpot(a: { pos: string; id: string }, b: { pos: string; id: string }): number {
  if (a.pos !== b.pos) return a.pos < b.pos ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
