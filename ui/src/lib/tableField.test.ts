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
 * Which tables the note window draws (lib/tableField.ts): every table the
 * cards draw, except the one being edited; none in Markdown mode. A state
 * built without the focus fields reveals the caret's line, as an editor with
 * focus does.
 */
import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { atDrawnTableEdge, drawnTables, tableCellAt } from './tableField';

const NOTE = 'Intro\n| a | b |\n| - | - |\n| 1 | 2 |\n\nMiddle\n| c |\n| - |\nEnd';
const at = (line: number) => {
  const state = EditorState.create({ doc: NOTE });
  return EditorState.create({ doc: NOTE, selection: { anchor: state.doc.line(line).from } });
};

describe('drawnTables', () => {
  it('in Hybrid, draws every table but the one the caret is in', () => {
    expect(drawnTables(at(1), 'hybrid')).toEqual([{ first: 2, last: 4 }, { first: 7, last: 8 }]);
    expect(drawnTables(at(3), 'hybrid')).toEqual([{ first: 7, last: 8 }]);
    expect(drawnTables(at(8), 'hybrid')).toEqual([{ first: 2, last: 4 }]);
  });

  it('in Preview, draws every table wherever the caret is: syntax never shown', () => {
    for (const line of [1, 3, 8]) {
      expect(drawnTables(at(line), 'preview')).toEqual([{ first: 2, last: 4 }, { first: 7, last: 8 }]);
    }
  });

  it('draws none in Markdown mode', () => {
    expect(drawnTables(at(1), 'markdown')).toEqual([]);
  });

  it('draws none in a code block, where the cards draw none either', () => {
    const state = EditorState.create({ doc: '```\n| a | b |\n| - | - |\n```\nText' , selection: { anchor: 0 } });
    expect(drawnTables(state, 'hybrid')).toEqual([]);
  });
});

describe('tableCellAt and atDrawnTableEdge (Preview)', () => {
  const doc = EditorState.create({ doc: NOTE }).doc;
  const state = (pos: number) => EditorState.create({ doc: NOTE, selection: { anchor: pos } });
  const posIn = (line: number, needle: string) => doc.line(line).from + doc.line(line).text.indexOf(needle);

  it('names the row and the cell a caret inside a drawn table is in', () => {
    expect(tableCellAt(state(0), 'preview', posIn(2, 'b'))).toMatchObject({ first: 2, last: 4, row: 0, col: 1 });
    expect(tableCellAt(state(0), 'preview', posIn(4, '1'))).toMatchObject({ row: 2, col: 0 });
    expect(tableCellAt(state(0), 'preview', posIn(3, '-'))).toMatchObject({ row: 0 });   // the delimiter row: the header
  });

  it('a table\'s edges are outside it; Hybrid has no cells to edit in place', () => {
    expect(tableCellAt(state(0), 'preview', doc.line(2).from)).toBeNull();
    expect(tableCellAt(state(0), 'preview', doc.line(4).to)).toBeNull();
    expect(tableCellAt(state(0), 'hybrid', posIn(2, 'b'))).toBeNull();
    expect(atDrawnTableEdge(state(0), 'preview', doc.line(2).from)).toBe('start');
    expect(atDrawnTableEdge(state(0), 'preview', doc.line(4).to)).toBe('end');
    expect(atDrawnTableEdge(state(0), 'preview', posIn(2, 'b'))).toBeNull();
    expect(atDrawnTableEdge(state(0), 'hybrid', doc.line(4).to)).toBeNull();
  });
});
