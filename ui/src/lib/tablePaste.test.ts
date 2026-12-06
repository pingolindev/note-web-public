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
 * Spreadsheet cells pasted as a table, and where a table goes in the text
 * (lib/tablePaste.ts).
 */
import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { tableBlocks } from './markdown';
import { EMPTY_TABLE, insertTableSpec, tableFromPaste } from './tablePaste';

const SHEET_HTML = '<google-sheets-html-origin><table><tr><td>Item</td></tr></table>';

describe('tableFromPaste', () => {
  it('turns a copied range into a table, the first row its header', () => {
    const t = tableFromPaste('Item\tQty\tPrice\nMilk\t2\t1.20\nBread\t1\t2.50\n', SHEET_HTML);
    expect(t).toBe('| Item | Qty | Price |\n| --- | --- | --- |\n| Milk | 2 | 1.20 |\n| Bread | 1 | 2.50 |');
    expect(tableBlocks(t!.split('\n'))).toEqual([{ start: 0, end: 4 }]);
  });

  it('reads Windows line ends and empty cells', () => {
    expect(tableFromPaste('a\tb\r\n\t2\r\n', SHEET_HTML)).toBe('| a | b |\n| --- | --- |\n|  | 2 |');
  });

  it('reads a quoted cell as one cell: its tab, line break and quotes', () => {
    expect(tableFromPaste('Name\tNote\n"Ann"\t"says ""hi""\nthen\tleaves"\n', SHEET_HTML))
      .toBe('| Name | Note |\n| --- | --- |\n| Ann | says "hi" then\tleaves |');
  });

  it('escapes a cell\'s own pipes', () => {
    expect(tableFromPaste('a|b\tc\nd\te', '')).toBe('| a\\|b | c |\n| --- | --- |\n| d | e |');
  });

  it('works without the HTML beside it, as some phones paste', () => {
    expect(tableFromPaste('x\ty\n1\t2', '')).toBe('| x | y |\n| --- | --- |\n| 1 | 2 |');
  });

  it('leaves what is not a range of cells', () => {
    for (const [text, html] of [
      ['one line\twith a tab', SHEET_HTML],                  // one row
      ['no tabs\nat all', SHEET_HTML],                       // no tab
      ['a\tb\nc', SHEET_HTML],                                // rows of different lengths
      ['\tif (x) {\n\t\treturn;', ''],                       // tab-indented code
      ['\tA int\n\tB string', ''],                           // code with one leading tab each
      ['\t\n\t', SHEET_HTML],                                 // nothing in it
      ['a\t"open\nb\tc', SHEET_HTML],                        // an unclosed quote
    ]) {
      expect(tableFromPaste(text, html), JSON.stringify(text)).toBeNull();
    }
    // With the spreadsheet's HTML, an empty first column is the spreadsheet's.
    expect(tableFromPaste('\tA\n\tB', SHEET_HTML)).toBe('|  | A |\n| --- | --- |\n|  | B |');
  });
});

/** Apply the spec to `doc` with the caret at `¦` (or the selection between
 *  two `¦`), return the text with `¦` at the new caret. */
function insert(docWithCaret: string, table: string, opts: Parameters<typeof insertTableSpec>[2]): string {
  const marks = [...docWithCaret.matchAll(/¦/g)].map((m, k) => m.index! - k);
  const doc = docWithCaret.replace(/¦/g, '');
  const state = EditorState.create({ doc, selection: { anchor: marks[0], head: marks[1] ?? marks[0] } });
  const next = state.update(insertTableSpec(state, table, opts)).state;
  const text = next.doc.toString();
  const at = next.selection.main.head;
  return text.slice(0, at) + '¦' + text.slice(at);
}

describe('insertTableSpec', () => {
  const T = '| a | b |\n| --- | --- |\n| 1 | 2 |';

  it('the toolbar\'s table on a blank line, the caret in its first header cell', () => {
    expect(insert('Intro\n¦\nAfter', EMPTY_TABLE, { replace: false, caret: 'header' }))
      .toBe('Intro\n| ¦ |  |\n| --- | --- |\n|  |  |\nAfter');
  });

  it('after a line\'s text: on the next line', () => {
    expect(insert('Intro¦', EMPTY_TABLE, { replace: false, caret: 'header' }))
      .toBe('Intro\n| ¦ |  |\n| --- | --- |\n|  |  |');
  });

  it('in the middle of a line: the rest of the line goes under the table', () => {
    expect(insert('Before ¦after', T, { replace: true, caret: 'after' }))
      .toBe('Before \n| a | b |\n| --- | --- |\n| 1 | 2 |¦\nafter');
  });

  it('keeps a line with a pipe under it out of the table', () => {
    expect(insert('¦\nx | y', T, { replace: true, caret: 'after' }))
      .toBe('| a | b |\n| --- | --- |\n| 1 | 2 |¦\n\nx | y');
    expect(insert('¦rest | here', T, { replace: true, caret: 'after' }))
      .toBe('| a | b |\n| --- | --- |\n| 1 | 2 |¦\n\nrest | here');
  });

  it('keeps a table above it apart: a blank line under one table is not its next row', () => {
    expect(insert('| a | b |\n| --- | --- |\n¦', T, { replace: true, caret: 'after' }))
      .toBe('| a | b |\n| --- | --- |\n\n| a | b |\n| --- | --- |\n| 1 | 2 |¦');
    expect(insert('x | y¦', EMPTY_TABLE, { replace: false, caret: 'header' }))
      .toBe('x | y\n\n| ¦ |  |\n| --- | --- |\n|  |  |');
    const two = insert('| a | b |\n| --- | --- |\n¦', T, { replace: true, caret: 'after' }).replace('¦', '');
    expect(tableBlocks(two.split('\n'))).toHaveLength(2);
  });

  it('a paste replaces the selection; the toolbar\'s table goes after it', () => {
    expect(insert('Keep ¦this¦ text', T, { replace: true, caret: 'after' }))
      .toBe('Keep \n| a | b |\n| --- | --- |\n| 1 | 2 |¦\ntext');
    expect(insert('Keep ¦this¦', EMPTY_TABLE, { replace: false, caret: 'header' }))
      .toBe('Keep this\n| ¦ |  |\n| --- | --- |\n|  |  |');
  });
});
