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
 * Typing a pipe table in the editor: Tab and Shift-Tab between cells, Enter
 * at a row's end, and where the caret goes for a tapped cell of a drawn table
 * (lib/tableField.ts).
 *
 * A row here is a line that starts and ends with `|` once trimmed. These
 * helpers do not check that the rows make a valid table: they work on what
 * the person typed, and the table is drawn only once it is valid
 * (lib/markdown.ts, tableBlocks).
 */
import type { EditorState, TransactionSpec } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { DELIMITER_ROW } from './markdown';

/** A line that starts and ends with `|` once trimmed. */
export function isTableRow(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.length >= 2 && trimmed.startsWith('|') && trimmed.endsWith('|');
}

/** The `|` that separate cells: every pipe but an escaped one (`\|`). */
export function separators(text: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < text.length; i++) if (text[i] === '|' && text[i - 1] !== '\\') out.push(i);
  return out;
}

/** How many cells a row with outer pipes has. */
function cellCount(row: string): number {
  return Math.max(1, separators(row).length - 1);
}

/** An empty row with as many cells as `row`: `|  |  |`. */
export function blankRowFor(row: string): string {
  return '|' + Array(cellCount(row)).fill('  ').join('|') + '|';
}

/** The delimiter row for `row`'s cells: `| --- | --- |`. */
export function delimiterRowFor(row: string): string {
  return '|' + Array(cellCount(row)).fill(' --- ').join('|') + '|';
}

/** A row whose cells are all empty: `|  |  |`. */
export function isEmptyTableRow(text: string): boolean {
  return /^\s*\|(\s*\|)+\s*$/.test(text);
}

/**
 * Where each cell's text sits in a row: from after its opening pipe to its
 * closing one (spaces included), as renderMarkdown splits it. One leading
 * and one trailing pipe are the row's edges; `\|` is a pipe in a cell.
 */
export function cellSpans(text: string): { from: number; to: number }[] {
  const start = text.length - text.trimStart().length;
  const end = text.trimEnd().length;
  let inner = separators(text).filter((p) => p >= start && p < end);
  let lo = start;
  let hi = end;
  if (inner.length && inner[0] === start) { lo = start + 1; inner = inner.slice(1); }
  if (inner.length && inner[inner.length - 1] === end - 1) { hi = end - 1; inner = inner.slice(0, -1); }
  const spans: { from: number; to: number }[] = [];
  let from = lo;
  for (const p of inner) { spans.push({ from, to: p }); from = p + 1; }
  spans.push({ from, to: Math.max(from, hi) });
  return spans;
}

/** A cell's text as typed into it: trimmed, `\|` read as `|`. Empty for a
 *  cell the row does not have. */
export function cellValue(text: string, col: number): string {
  const span = cellSpans(text)[col];
  return span ? text.slice(span.from, span.to).trim().replace(/\\\|/g, '|') : '';
}

/**
 * The change that writes `value` into cell `col` of the row at `lineFrom`
 * (its text `text`): the cell between its pipes becomes ` value `, its pipes
 * escaped. A row short of that cell gets the missing cells, empty, first.
 */
export function setCellChange(lineFrom: number, text: string, col: number, value: string): { from: number; to: number; insert: string } {
  const cell = value.replace(/\r?\n/g, ' ').replace(/\|/g, '\\|');
  const spans = cellSpans(text);
  if (col < spans.length) {
    return { from: lineFrom + spans[col].from, to: lineFrom + spans[col].to, insert: ` ${cell} ` };
  }
  const trimmed = text.trimEnd();
  const closed = trimmed.endsWith('|') && !trimmed.endsWith('\\|');
  const missing = Array(col - spans.length).fill('  |').join('');
  return {
    from: lineFrom + trimmed.length,
    to: lineFrom + text.length,
    insert: (closed ? '' : ' |') + missing + ` ${cell} |`,
  };
}

/** Where cell `col` (0-based) of a row begins, just inside it as Tab lands:
 *  after its pipe and one space. A cell the row does not have: the line's end. */
export function cellCaret(text: string, col: number): number {
  const seps = separators(text);
  const leading = text.trimStart().startsWith('|');
  const k = leading ? col : col - 1;
  if (k < 0) return text.length - text.trimStart().length;
  if (k >= seps.length) return text.length;
  const p = seps[k];
  return text[p + 1] === ' ' ? p + 2 : p + 1;
}

/**
 * Enter in a table row: anywhere after its first pipe. A row cannot hold a
 * line break, so splitting one never makes sense, and the caret is rarely at
 * the row's end: after typing in the last cell it is before the closing ` |`
 * (a plain Enter there would split the row). Before the first pipe Enter is
 * an ordinary new line, so a table can still be pushed down.
 *
 * - The first row of a new table (no row above it, none below): its
 *   delimiter row and an empty row follow, the caret in the empty
 *   row's first cell. The delimiter row is what makes the rows a
 *   table, and typed by hand after the header it would land inside
 *   the empty row Enter has just added, which leaves no table at all.
 * - A header with its delimiter row under it: the new row goes under the
 *   delimiter row, as the first row of the body. Between the two it would
 *   break the table.
 * - An empty last row: the table ends there, as an empty list item ends a
 *   list. The row becomes the empty line after the table.
 * - Any other row: an empty row follows, the caret in its first cell.
 *
 * Null anywhere else, so Enter does what it does everywhere else.
 */
export function tableEnterSpec(state: EditorState): TransactionSpec | null {
  const sel = state.selection.main;
  if (!sel.empty) return null;
  const doc = state.doc;
  const line = doc.lineAt(sel.head);
  if (!isTableRow(line.text) || sel.head - line.from <= line.text.indexOf('|')) return null;
  const prev = line.number > 1 ? doc.line(line.number - 1).text : null;
  const next = line.number < doc.lines ? doc.line(line.number + 1).text : null;
  const rowAbove = prev !== null && isTableRow(prev);
  const rowBelow = next !== null && (isTableRow(next) || DELIMITER_ROW.test(next));
  if (!rowAbove && !rowBelow) {
    const delimiter = delimiterRowFor(line.text);
    const blank = blankRowFor(line.text);
    const blankFrom = line.to + 1 + delimiter.length + 1;
    return {
      changes: { from: line.to, insert: '\n' + delimiter + '\n' + blank },
      selection: { anchor: blankFrom + cellCaret(blank, 0) },
      scrollIntoView: true,
    };
  }
  if (!rowAbove && next !== null && DELIMITER_ROW.test(next)) {
    const delimiterLine = doc.line(line.number + 1);
    const blank = blankRowFor(line.text);
    return {
      changes: { from: delimiterLine.to, insert: '\n' + blank },
      selection: { anchor: delimiterLine.to + 1 + cellCaret(blank, 0) },
      scrollIntoView: true,
    };
  }
  if (rowAbove && !rowBelow && isEmptyTableRow(line.text)) {
    return { changes: { from: line.from, to: line.to }, selection: { anchor: line.from }, scrollIntoView: true };
  }
  const blank = blankRowFor(line.text);
  return {
    changes: { from: line.to, insert: '\n' + blank },
    selection: { anchor: line.to + 1 + cellCaret(blank, 0) },
    scrollIntoView: true,
  };
}

/** Tab in a table row jumps to the start of the next cell. At the last
 *  cell of the last row, inserts a new row and parks the cursor in its
 *  first cell. Returns false outside table context so Tab falls through
 *  to the indent (runIndent). */
export function tableTabNext(view: EditorView): boolean {
  const { head } = view.state.selection.main;
  const line = view.state.doc.lineAt(head);
  if (!isTableRow(line.text)) return false;
  const pipes = separators(line.text);
  const offset = head - line.from;
  const next = pipes.find(p => p > offset);
  if (next !== undefined && next !== pipes[pipes.length - 1]) {
    // Land just inside the next cell (after `| `). If no space follows,
    // land right after the pipe.
    const after = line.text[next + 1] === ' ' ? next + 2 : next + 1;
    view.dispatch({ selection: { anchor: line.from + after } });
    return true;
  }
  // At/past the last pipe: move to next row's first cell, creating a
  // new row if there isn't one.
  if (line.number < view.state.doc.lines) {
    const nextLine = view.state.doc.line(line.number + 1);
    if (isTableRow(nextLine.text)) {
      view.dispatch({ selection: { anchor: nextLine.from + cellCaret(nextLine.text, 0) } });
      return true;
    }
  }
  const blank = blankRowFor(line.text);
  view.dispatch({
    changes: { from: line.to, insert: '\n' + blank },
    selection: { anchor: line.to + 1 + cellCaret(blank, 0) },
  });
  return true;
}

/** Shift-Tab in a table row jumps to the start of the previous cell. */
export function tableTabPrev(view: EditorView): boolean {
  const { head } = view.state.selection.main;
  const line = view.state.doc.lineAt(head);
  if (!isTableRow(line.text)) return false;
  const pipes = separators(line.text);
  const offset = head - line.from;
  // Find the pipe that immediately precedes the cursor's cell, since we
  // want the one *before* that.
  let curIdx = -1;
  for (let i = 0; i < pipes.length; i++) {
    if (pipes[i] >= offset) break;
    curIdx = i;
  }
  if (curIdx <= 0) return true; // already in first cell: swallow Tab
  const target = pipes[curIdx - 1];
  const after = line.text[target + 1] === ' ' ? target + 2 : target + 1;
  view.dispatch({ selection: { anchor: line.from + after } });
  return true;
}
