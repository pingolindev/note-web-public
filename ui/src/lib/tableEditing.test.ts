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
 * Typing a table: Enter at a row's end, and where a tapped cell's caret goes.
 * A plain Enter after the header would add an empty row that the delimiter
 * row then lands in, which breaks a table typed line by line.
 */
import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { tableBlocks } from './markdown';
import { blankRowFor, cellCaret, cellSpans, cellValue, delimiterRowFor, isEmptyTableRow, setCellChange, tableEnterSpec } from './tableEditing';

/** Enter with the caret at `|` in `doc` (the bar is removed): the text and the caret after. */
function enter(docWithCaret: string): { doc: string; caret: string } | null {
  const at = docWithCaret.indexOf('¦');
  const doc = docWithCaret.replace('¦', '');
  const state = EditorState.create({ doc, selection: { anchor: at } });
  const spec = tableEnterSpec(state);
  if (!spec) return null;
  const next = state.update(spec).state;
  const text = next.doc.toString();
  const head = next.selection.main.head;
  return { doc: text, caret: text.slice(0, head) + '¦' + text.slice(head) };
}

describe('Enter at the end of a table row', () => {
  it('after a new table\'s first row: its delimiter row and an empty row, caret in the first cell', () => {
    const r = enter('Shopping:\n| Item | Qty | Price |¦')!;
    expect(r.caret).toBe('Shopping:\n| Item | Qty | Price |\n| --- | --- | --- |\n| ¦ |  |  |');
    expect(tableBlocks(r.doc.split('\n'))).toEqual([{ start: 1, end: 4 }]);
  });

  it('typed on from there, the rows are a table', () => {
    const r = enter('| Item | Qty |¦')!;
    const typed = r.caret.replace('| ¦ |  |', '| Milk | 2 |');
    expect(tableBlocks(typed.split('\n'))).toEqual([{ start: 0, end: 3 }]);
  });

  it('after a body row: an empty row', () => {
    expect(enter('| a | b |\n| - | - |\n| 1 | 2 |¦')!.caret).toBe('| a | b |\n| - | - |\n| 1 | 2 |\n| ¦ |  |');
  });

  it('after a header with its delimiter row under it: the new row goes under the delimiter', () => {
    expect(enter('| a | b |¦\n| - | - |\n| 1 | 2 |')!.caret).toBe('| a | b |\n| - | - |\n| ¦ |  |\n| 1 | 2 |');
  });

  it('on an empty last row: the table ends, the row becomes the empty line after it', () => {
    const r = enter('| a | b |\n| - | - |\n| 1 | 2 |\n|  |  |¦')!;
    expect(r.caret).toBe('| a | b |\n| - | - |\n| 1 | 2 |\n¦');
    expect(enter('| a | b |\n| - | - |\n|  |  |¦\nAfter.')!.caret).toBe('| a | b |\n| - | - |\n¦\nAfter.');
  });

  it('on an empty row with rows under it: an empty row, the table goes on', () => {
    expect(enter('| a | b |\n| - | - |\n|  |  |¦\n| 1 | 2 |')!.caret).toBe('| a | b |\n| - | - |\n|  |  |\n| ¦ |  |\n| 1 | 2 |');
  });

  it('counts cells without the escaped pipes', () => {
    expect(enter('| a \\| b | c |¦')!.caret).toBe('| a \\| b | c |\n| --- | --- |\n| ¦ |  |');
  });

  it('anywhere in a row: the row stays whole, the new row goes under it', () => {
    // After typing in the last cell the caret is before the closing ` |`.
    expect(enter('| a | b |\n| - | - |\n| 1 | 2¦ |')!.caret).toBe('| a | b |\n| - | - |\n| 1 | 2 |\n| ¦ |  |');
    expect(enter('| a | b |\n| - | - |\n| ¦1 | 2 |')!.caret).toBe('| a | b |\n| - | - |\n| 1 | 2 |\n| ¦ |  |');
    expect(enter('| Item ¦| Qty |')!.caret).toBe('| Item | Qty |\n| --- | --- |\n| ¦ |  |');
  });

  it('does nothing elsewhere: before a row\'s first pipe, outside a table, over a selection', () => {
    expect(enter('Intro\n¦| a | b |\n| - | - |')).toBeNull();
    expect(enter('Intro\n  ¦| a | b |')).toBeNull();
    expect(enter('plain text¦')).toBeNull();
    const state = EditorState.create({ doc: '| a | b |', selection: { anchor: 0, head: 9 } });
    expect(tableEnterSpec(state)).toBeNull();
  });
});

describe('row helpers', () => {
  it('make rows to match a row\'s cells', () => {
    expect(blankRowFor('| a | b | c |')).toBe('|  |  |  |');
    expect(delimiterRowFor('| a | b | c |')).toBe('| --- | --- | --- |');
    expect(isEmptyTableRow('|  |  |')).toBe(true);
    expect(isEmptyTableRow('| a |  |')).toBe(false);
  });

  it('put a tapped cell\'s caret just inside it', () => {
    expect(cellCaret('| a | b |', 0)).toBe(2);
    expect(cellCaret('| a | b |', 1)).toBe(6);
    expect(cellCaret('| a | b |', 2)).toBe(9);    // a cell the row does not have: its end
    expect(cellCaret('a | b', 0)).toBe(0);
    expect(cellCaret('a | b', 1)).toBe(4);
    expect(cellCaret('|a|b|', 1)).toBe(3);
    expect(cellCaret('  | a |', 0)).toBe(4);
    expect(cellCaret('| x \\| y | z |', 1)).toBe(11);
  });
});

describe('a cell written in place (Preview)', () => {
  /** The row after writing `value` into cell `col`. */
  const write = (row: string, col: number, value: string) => {
    const c = setCellChange(0, row, col, value);
    return row.slice(0, c.from) + c.insert + row.slice(c.to);
  };

  it('finds each cell\'s text between its pipes', () => {
    const row = '| a | b |';
    expect(cellSpans(row).map((s) => row.slice(s.from, s.to))).toEqual([' a ', ' b ']);
    expect(cellSpans('a | b').map((s) => 'a | b'.slice(s.from, s.to))).toEqual(['a ', ' b']);
    expect(cellSpans('|  |  |')).toHaveLength(2);
    expect(cellSpans('| x \\| y | z |')).toHaveLength(2);
  });

  it('reads a cell as typed into it', () => {
    expect(cellValue('| Milk | 2 |', 0)).toBe('Milk');
    expect(cellValue('| x \\| y | z |', 0)).toBe('x | y');
    expect(cellValue('| a |', 3)).toBe('');
  });

  it('writes a cell, escaping its pipes and keeping the rest of the row', () => {
    expect(write('| Milk | 2 |', 1, '12')).toBe('| Milk | 12 |');
    expect(write('| Milk | 2 |', 0, 'a|b')).toBe('| a\\|b | 2 |');
    expect(write('|  |  |', 0, 'Name')).toBe('| Name |  |');
    expect(write('| a |', 2, 'c')).toBe('| a |  | c |');
    expect(write('a | b', 1, 'x')).toBe('a | x ');   // a bare row: the cell keeps its padding
  });
});
