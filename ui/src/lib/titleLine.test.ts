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
import { caretInOneLine, oneLine } from './titleLine';

describe('a title is one line', () => {
  it('reads each line break as a space, a Windows one as one space', () => {
    expect(oneLine('Groceries\nfor Sunday')).toBe('Groceries for Sunday');
    expect(oneLine('Groceries\r\nfor Sunday')).toBe('Groceries for Sunday');
    expect(oneLine('a\rb\u2028c\u2029d\ve\ff')).toBe('a b c d e f');
    expect(oneLine('週末の\n買い物')).toBe('週末の 買い物');
  });

  it('leaves a title without line breaks as it is, spaces and all', () => {
    for (const t of ['', 'Title', '  two  spaces  ', 'Ünïcödé 😀 タイトル 제목 标题']) expect(oneLine(t)).toBe(t);
  });

  it('keeps the caret after what was before it', () => {
    expect(caretInOneLine('ab\r\ncd', 6)).toBe(5);
    expect(caretInOneLine('ab\r\ncd', 4)).toBe(3);
    expect(caretInOneLine('ab\ncd', 3)).toBe(3);
    expect(caretInOneLine('abcd', 2)).toBe(2);
  });
});
