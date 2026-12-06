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
 * tableBlocks finds exactly the tables renderMarkdown draws: the note window
 * draws a table where the card does, and nowhere else.
 */
import { describe, expect, it } from 'vitest';
import { renderMarkdown, tableBlocks } from './markdown';

const drawn = (md: string) => (renderMarkdown(md).match(/<table/g) ?? []).length;
const blocks = (md: string) => tableBlocks(md.split('\n'));

describe('tableBlocks', () => {
  it('finds a table, its rows, and where it ends', () => {
    const md = 'Shopping:\n| Item | Qty |\n| :--- | --: |\n| Milk | 2 |\n| Bread | 1 |\n\nAfter.';
    expect(blocks(md)).toEqual([{ start: 1, end: 5 }]);
    expect(drawn(md)).toBe(1);
  });

  it('takes the bare GFM shape, and two tables apart', () => {
    const md = 'a | b\n--- | ---\n1 | 2\n\n| c |\n| - |\n| 3 |';
    expect(blocks(md)).toEqual([{ start: 0, end: 3 }, { start: 4, end: 7 }]);
    expect(drawn(md)).toBe(2);
  });

  it('leaves what renderMarkdown leaves', () => {
    for (const md of [
      'cost | 5\n----',                                   // the delimiter row's cells do not match
      '```\n| a | b |\n| - | - |\n```',                   // fenced code
      '$$\n| a | b |\n| - | - |\n$$',                     // a math block
      '# a | b\n| - | - |',                               // a heading
      'a \\| b\n--- | ---',                               // only an escaped pipe
      '| a | b |\n| --',                                  // a delimiter cut short
      'a | b',                                            // a pipe in prose
    ]) {
      expect(blocks(md), md).toEqual([]);
      expect(drawn(md), md).toBe(0);
    }
  });

  it('leaves a callout\'s table to the callout: the card draws it in the callout\'s box, the window does not', () => {
    // The card renders a callout's lines as markdown, inside its box. In the
    // window those lines keep their `> ` and the callout's own look, and a
    // drawn table would break out of the box, so they stay text there.
    const md = '> [!note] Tip\n> | a | b |\n> | - | - |';
    expect(blocks(md)).toEqual([]);
    expect(drawn(md)).toBe(1);
  });

  it('agrees with renderMarkdown on generated notes', () => {
    const pool = [
      '| a | b |', '| --- | --- |', '|:-|-:|', 'x | y', '--- | ---', '| c |', '| - |', '|  |  |',
      '```', '$$', '> [!note] t', '> | a | b |', '>', '# h | i', '---', 'text', '', 'a \\| b',
      '![p](attachment:0b6c5f1e-3d7a-4c2b-9e8f-1a2b3c4d5e6f)', '- item | x', '  | indented | row |',
    ];
    let seed = 20261129;
    const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (let n = 0; n < 3000; n++) {
      const lines = Array.from({ length: 1 + Math.floor(next() * 12) }, () => pool[Math.floor(next() * pool.length)]);
      const md = lines.join('\n');
      const found = tableBlocks(lines);
      expect(found.length, JSON.stringify(md)).toBe(drawn(md));
      for (let k = 0; k < found.length; k++) {
        expect(found[k].start).toBeLessThan(found[k].end);
        if (k > 0) expect(found[k].start).toBeGreaterThanOrEqual(found[k - 1].end);
        // Each found table drawn on its own is one table.
        expect(drawn(lines.slice(found[k].start, found[k].end).join('\n')), JSON.stringify(md)).toBe(1);
      }
    }
  });
});
