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
import { INLINE_IMAGE_LINE, inlineImageIds, inlineImageRef, rewriteInlineIds } from './inlineImages';

const A = '3f6c0b2a-1d4e-4c8b-9a7f-2e5d6c8b1a04';
const B = 'b1e2c3d4-5f60-4718-8a9b-0c1d2e3f4a5b';

describe('inlineImages', () => {
  it('writes a reference the syntax can hold, whatever the name', () => {
    expect(inlineImageRef(A, 'photo.jpg')).toBe(`![photo.jpg](attachment:${A})`);
    expect(inlineImageRef(A.toUpperCase(), 'a [b]\nc\\d')).toBe(`![a b c d](attachment:${A})`);
    expect(inlineImageRef(A, '  ')).toBe(`![image](attachment:${A})`);
    expect(INLINE_IMAGE_LINE.test(inlineImageRef(A, 'x ] y'))).toBe(true);
  });

  it('finds the images a text shows, each alone on its line', () => {
    const text = [
      'Before',
      `![photo.jpg](attachment:${A})`,
      `  ![second](attachment:${B.toUpperCase()})  `,
      `Words then ![inline](attachment:${A}) more`,
      '![web](https://example.com/x.png)',
      '![nope](attachment:not-a-uuid)',
    ].join('\n');
    expect([...inlineImageIds(text)].sort()).toEqual([A, B].sort());
  });

  it("rewrites a restore's new ids and leaves the rest", () => {
    const text = `x\n![a](attachment:${A})\n![b](attachment:${B})\n[link](attachment:${A})`;
    const out = rewriteInlineIds(text, new Map([[A, '11111111-2222-4333-8444-555555555555']]));
    expect(out).toBe(`x\n![a](attachment:11111111-2222-4333-8444-555555555555)\n![b](attachment:${B})\n[link](attachment:${A})`);
    expect(rewriteInlineIds(text, new Map())).toBe(text);
  });
});
