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
 * Evernote's tables imported as pipe tables. The tag strip
 * alone would run each row's cells together into one word.
 */
import { describe, expect, it } from 'vitest';
import { renderMarkdown, tableBlocks } from '../../markdown';
import { enmlToText } from './evernoteEnex';

const ENML = (body: string) =>
  '<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE en-note SYSTEM "http://xml.evernote.com/pub/enml2.dtd">'
  + `<en-note><div>Shopping</div>${body}<div>After</div></en-note>`;

describe('enmlToText, tables', () => {
  it('a table becomes a pipe table, the first row its header, and the cards draw it', () => {
    const text = enmlToText(ENML(
      '<table style="border-collapse: collapse;"><colgroup><col/><col/></colgroup><tbody>'
      + '<tr><td><div>Item</div></td><td><div>Qty</div></td></tr>'
      + '<tr><td><div>Milk</div></td><td><div>2</div></td></tr>'
      + '<tr><td><div>Bread &amp; jam</div></td><td><div><br/></div></td></tr>'
      + '</tbody></table>',
    ));
    expect(text).toBe('Shopping\n\n| Item | Qty |\n| --- | --- |\n| Milk | 2 |\n| Bread & jam |  |\n\nAfter');
    const lines = text.split('\n');
    expect(tableBlocks(lines)).toEqual([{ start: 2, end: 6 }]);
    expect(renderMarkdown(text)).toContain('<table class="md-table">');
  });

  it('pads short rows, joins a cell\'s lines and escapes its pipes', () => {
    const text = enmlToText(ENML(
      '<table><tr><th>A</th><th>B</th><th>C</th></tr>'
      + '<tr><td>one<br/>two</td><td>x | y &#124; z</td></tr></table>',
    ));
    expect(text).toContain('| A | B | C |\n| --- | --- | --- |\n| one two | x \\| y \\| z |  |');
  });

  it('a table inside another\'s cell ends up as text in that cell', () => {
    const text = enmlToText(ENML(
      '<table><tr><td>Outer</td><td><table><tr><td>in1</td><td>in2</td></tr></table></td></tr></table>',
    ));
    expect(text).toContain('| Outer | \\| in1 \\| in2 \\| \\| --- \\| --- \\| |');
    expect(tableBlocks(text.split('\n'))).toHaveLength(1);
  });

  it('leaves the rest as it was', () => {
    expect(enmlToText(ENML('<ul><li>one</li><li>two</li></ul>'))).toBe('Shopping\n\none\n\ntwo\n\nAfter');
  });
});
