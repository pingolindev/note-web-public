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
 * The smallest change from `now` to `target`: what the two share at the start
 * and at the end stays, the middle is replaced. Null when they are the same.
 * Never splits a surrogate pair: an emoji is changed whole or not at all.
 */
export function smallestChange(now: string, target: string): { from: number; to: number; insert: string } | null {
  if (now === target) return null;
  const most = Math.min(now.length, target.length);
  let head = 0;
  while (head < most && now.charCodeAt(head) === target.charCodeAt(head)) head++;
  if (head > 0 && isHighSurrogate(now.charCodeAt(head - 1))) head--;
  let tail = 0;
  while (tail < most - head && now.charCodeAt(now.length - 1 - tail) === target.charCodeAt(target.length - 1 - tail)) tail++;
  if (tail > 0 && isLowSurrogate(now.charCodeAt(now.length - tail))) tail--;
  return { from: head, to: now.length - tail, insert: target.slice(head, target.length - tail) };
}

const isHighSurrogate = (c: number) => c >= 0xd800 && c <= 0xdbff;
const isLowSurrogate = (c: number) => c >= 0xdc00 && c <= 0xdfff;
