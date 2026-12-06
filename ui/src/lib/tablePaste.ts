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
 * A table put into the text: a pasted range of spreadsheet cells, or the
 * format toolbar's empty table.
 *
 * Google Sheets, Excel, Numbers and LibreOffice
 * put a copied range on the clipboard as
 * tab-separated text, with an HTML table beside
 * it. Pasted into a note it arrived as lines with
 * tabs in them.
 */
import type { EditorState, TransactionSpec } from '@codemirror/state';

/** Tab-separated text, read as a spreadsheet writes it: a cell in double
 *  quotes may hold tabs, line breaks and doubled quotes. Null for an
 *  unclosed quote, which no spreadsheet writes. */
function parseTsv(text: string): string[][] | null {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let cellStart = true;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
      continue;
    }
    if (ch === '"' && cellStart) { quoted = true; cellStart = false; continue; }
    if (ch === '\t' || ch === '\n') {
      row.push(cell);
      cell = '';
      cellStart = true;
      if (ch === '\n') { rows.push(row); row = []; }
      continue;
    }
    cell += ch;
    cellStart = false;
  }
  if (quoted) return null;
  row.push(cell);
  rows.push(row);
  return rows;
}

const cellText = (cell: string) => cell.replace(/\s*\n\s*/g, ' ').trim().replace(/\|/g, '\\|');
const row = (cells: string[]) => '| ' + cells.map(cellText).join(' | ') + ' |';

/**
 * The pipe table for pasted spreadsheet cells, or null when the paste is not
 * that.
 *
 * Two rows or more, and every row with the same number of cells, two or
 * more: spreadsheets write exactly that, empty cells included. Without an HTML
 * table beside the text (some phones' clipboards), a row may not start with
 * a tab, or tab-indented code would pass. The first row is the header; a
 * cell's own pipes are escaped and its line breaks become spaces.
 */
export function tableFromPaste(text: string, html = ''): string | null {
  const normal = text.replace(/\r\n?/g, '\n').replace(/\n$/, '');
  if (!normal.includes('\t') || !normal.includes('\n')) return null;
  const rows = parseTsv(normal);
  if (!rows || rows.length < 2) return null;
  const cols = rows[0].length;
  if (cols < 2 || rows.some((r) => r.length !== cols)) return null;
  if (!/<table[\s>]/i.test(html) && rows.some((r) => r[0] === '' && r.some((c) => c !== ''))) return null;
  if (rows.every((r) => r.every((c) => c.trim() === ''))) return null;
  return [row(rows[0]), '|' + Array(cols).fill(' --- ').join('|') + '|', ...rows.slice(1).map(row)].join('\n');
}

/** The toolbar's table: two columns, a header and a row, all empty. */
export const EMPTY_TABLE = '|  |  |\n| --- | --- |\n|  |  |';

/**
 * Put `table` into the text at the selection, on lines of its own: a blank
 * line takes it as it is, text before or after the caret stays on its own
 * line, and a line with a pipe above or below it is kept apart by an empty
 * line (it would join the table). `replace` replaces the selection (a paste); otherwise the table goes
 * after it. The caret goes into the header's first cell (`caret: 'header'`)
 * or after the table.
 */
export function insertTableSpec(
  state: EditorState,
  table: string,
  opts: { replace: boolean; caret: 'header' | 'after' },
): TransactionSpec {
  const sel = state.selection.main;
  const from = opts.replace ? sel.from : sel.to;
  const doc = state.doc;
  const startLine = doc.lineAt(from);
  const endLine = doc.lineAt(sel.to);
  const before = doc.sliceString(startLine.from, from);
  const after = doc.sliceString(sel.to, endLine.to).trim();
  // The line above the table: the caret's own when text precedes it there.
  // One with a pipe would take the table in as its rows: an empty line between.
  const above = before.trim() !== '' ? before : startLine.number > 1 ? doc.line(startLine.number - 1).text : '';
  const lead = (before.trim() === '' ? '' : '\n') + (above.includes('|') && above.trim() !== '' ? '\n' : '');
  const nextLine = endLine.number < doc.lines ? doc.line(endLine.number + 1).text : '';
  // What followed the caret on its line goes under the table, on a line of
  // its own; a line with a pipe right under the table would join it.
  const tail = after !== '' ? (after.includes('|') ? '\n\n' : '\n') + after
    : nextLine.includes('|') && nextLine.trim() !== '' ? '\n' : '';
  // From the line's start when only blanks precede: the table owns its lines.
  const at = lead ? from : startLine.from;
  const tableFrom = at + lead.length;
  return {
    changes: { from: at, to: endLine.to, insert: lead + table + tail },
    selection: { anchor: opts.caret === 'header' ? tableFrom + 2 : tableFrom + table.length },
    scrollIntoView: true,
  };
}
