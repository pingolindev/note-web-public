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
 * Pipe tables drawn as tables in the note window.
 *
 * Tables written in `| --- |` style markdown: the cards
 * drew a table; the note window, in every mode, showed the
 * rows as `| a | b |` text. In Preview mode, a table with
 * the caret in it still showed its markdown text, and
 * Preview is "Formatting always rendered, syntax never
 * shown".
 *
 * What it does: a table is drawn by the same renderer as the cards
 * (renderMarkdown), so the two always agree, and only where that renderer
 * finds a table (tableBlocks).
 * - Hybrid ("Markdown visible on active line"): the table the caret is in
 *   shows its rows as text to edit; a tap on a cell puts the caret there.
 * - Preview: every table stays drawn. A tap on a cell edits that cell in
 *   place: Tab and Shift-Tab move between cells, Enter goes down a row (adds
 *   one at the end; on an empty last row the table ends), Escape leaves. The
 *   caret put inside a table by anything else (the toolbar's Table, Enter
 *   after a new table's first row) edits the cell it lands in the same way.
 *   Text typed at a drawn table's edge goes on a line of its own.
 * - Markdown: the text, as before.
 *
 * Block decorations come from a state field: CodeMirror does not take them
 * from a view plugin. Like the math blocks, the deletion keys are not blocked
 * at its edges: Backspace after a table joins lines as it does anywhere.
 */
import { EditorState, Facet, RangeSetBuilder, StateField, type Extension, type Text } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import type { EditorMode } from './editorModeOverrides';
import { renderMarkdown, tableBlocks } from './markdown';
import { revealLineOf } from './markdownDecorations';
import { sanitizeHtml } from './sanitizeHtml';
import { LONG_PRESS_MS, linkAddressAt, openLink } from './linkOpen';
import { blankRowFor, cellCaret, cellSpans, cellValue, isEmptyTableRow, setCellChange } from './tableEditing';
import { t } from './i18n';

/** tableBlocks for a document, once per document (Text is immutable). */
const blocksCache = new WeakMap<Text, { start: number; end: number }[]>();
function blocksOf(doc: Text): { start: number; end: number }[] {
  let blocks = blocksCache.get(doc);
  if (!blocks) {
    blocks = tableBlocks(doc.toJSON());
    blocksCache.set(doc, blocks);
  }
  return blocks;
}

/** The tables to draw in this state: 1-based first and last lines. Hybrid
 *  leaves out the one the caret is in; Preview draws them all. */
export function drawnTables(state: EditorState, mode: EditorMode): { first: number; last: number }[] {
  if (mode === 'markdown') return [];
  const revealed = mode === 'hybrid' ? revealLineOf(state) : null;
  const out: { first: number; last: number }[] = [];
  for (const { start, end } of blocksOf(state.doc)) {
    const first = start + 1;
    const last = end;
    if (revealed !== null && revealed >= first && revealed <= last) continue;
    out.push({ first, last });
  }
  return out;
}

/** In Preview, the drawn table that holds `pos` strictly inside (its edges
 *  are outside it), with the line of the row (0 the header, 2 on the body
 *  rows; the delimiter row counts as the header) and the cell there. */
export function tableCellAt(state: EditorState, mode: EditorMode, pos: number):
  { first: number; last: number; row: number; col: number } | null {
  if (mode !== 'preview') return null;
  const doc = state.doc;
  for (const t of drawnTables(state, mode)) {
    const from = doc.line(t.first).from;
    const to = doc.line(t.last).to;
    if (pos <= from || pos >= to) continue;
    const line = doc.lineAt(pos);
    const offset = line.number - t.first;
    const row = offset === 1 ? 0 : offset;
    const text = row === offset ? line.text : doc.line(t.first).text;
    const at = pos - line.from;
    const spans = cellSpans(text);
    let col = spans.findIndex((s) => at <= s.to);
    if (col < 0) col = spans.length - 1;
    return { ...t, row, col: Math.max(0, col) };
  }
  return null;
}

/** In Preview, whether `pos` is at a drawn table's edge: its first line's
 *  start or its last line's end, the only caret places a drawn table has. */
export function atDrawnTableEdge(state: EditorState, mode: EditorMode, pos: number): 'start' | 'end' | null {
  if (mode !== 'preview') return null;
  for (const t of drawnTables(state, mode)) {
    if (pos === state.doc.line(t.first).from) return 'start';
    if (pos === state.doc.line(t.last).to) return 'end';
  }
  return null;
}

/** The DOM row of a table line offset (0 header, 2 on body rows). */
function domRow(box: HTMLElement, row: number): HTMLTableRowElement | null {
  if (row === 0) return box.querySelector('thead tr');
  return (box.querySelectorAll('tbody tr')[row - 2] as HTMLTableRowElement | undefined) ?? null;
}

/** The line offset and cell of a drawn cell. */
function cellPlace(cell: Element): { row: number; col: number } {
  const tr = cell.parentElement as HTMLTableRowElement;
  const body = tr.parentElement?.tagName === 'TBODY';
  return { row: body ? [...tr.parentElement!.children].indexOf(tr) + 2 : 0, col: [...tr.children].indexOf(cell) };
}

class TableWidget extends WidgetType {
  constructor(readonly source: string, readonly rows: number, readonly editable: boolean) {
    super();
  }

  eq(other: TableWidget): boolean {
    return other.source === this.source && other.editable === this.editable;
  }

  get estimatedHeight(): number {
    return 12 + this.rows * 32;
  }

  toDOM(view: EditorView): HTMLElement {
    const box = document.createElement('div');
    box.className = 'cm-md-table';
    box.innerHTML = sanitizeHtml(renderMarkdown(this.source));
    // Where a tap on a cell puts the caret: in that cell's text. Hybrid shows
    // the table's rows with it there; in Preview the cell is edited in place
    // (cellEditorPlugin), opened at once, inside the tap: iOS raises the
    // keyboard only for a field focused while the tap is handled.
    const tap = (target: HTMLElement, longPress = false) => {
      // A link in a cell opens, as one in the text does (lib/linkOpen); the
      // rest of the cell, or a long press, edits the cell.
      const href = longPress ? null : linkAddressAt(target, box, 'a[href]', 'href');
      if (href) {
        openLink(href);
        return;
      }
      const cell = target.closest('th, td');
      const { row, col } = cell ? cellPlace(cell) : { row: 0, col: 0 };
      const doc = view.state.doc;
      const firstLine = doc.lineAt(view.posAtDOM(box)).number;
      const line = doc.line(Math.min(firstLine + row, doc.lines));
      view.dispatch({ selection: { anchor: line.from + cellCaret(line.text, Math.max(0, col)) }, scrollIntoView: true });
      if (this.editable) view.plugin(cellEditorPlugin)?.follow();
      else view.focus();
    };
    const inField = (e: Event) => !!(e.target as HTMLElement).closest('input.cm-md-table-input');
    // A finger: its touchend, cancelled. Left alone, the browser goes on to
    // place its own caret for the tap: iOS sends no click for a tap inside the
    // editable text at all, and Android puts the caret
    // where the finger was after the table has turned into its text (the
    // typing then goes to the end of the delimiter row). A press that moved
    // is a scroll and stays the browser's.
    let start: { x: number; y: number; at: number } | null = null;
    box.addEventListener('touchstart', (e) => {
      const t = e.touches[0];
      start = t && !inField(e) ? { x: t.clientX, y: t.clientY, at: Date.now() } : null;
    }, { passive: true });
    box.addEventListener('touchend', (e) => {
      const begin = start;
      start = null;
      const t = e.changedTouches[0];
      if (!begin || !t || Math.hypot(t.clientX - begin.x, t.clientY - begin.y) > 10) return;
      e.preventDefault();
      tap(e.target as HTMLElement, Date.now() - begin.at > LONG_PRESS_MS);
    }, { passive: false });
    // A mouse: its click (the editor ignores the table's own mousedown). The
    // click also keeps a link in a cell from taking the note window away: the
    // link opens outside it, through tap.
    box.addEventListener('click', (e) => {
      if (inField(e)) return;
      e.preventDefault();
      tap(e.target as HTMLElement);
    });
    return box;
  }

  /** While a cell is edited, the table is patched around it, not rebuilt:
   *  rebuilding would take the field being typed in away. */
  updateDOM(dom: HTMLElement): boolean {
    const active = dom.querySelector('input.cm-md-table-input');
    if (!active || !this.editable) return false;
    const fresh = document.createElement('div');
    fresh.innerHTML = sanitizeHtml(renderMarkdown(this.source));
    const oldCells = [...dom.querySelectorAll('tr')].map((tr) => tr.children.length);
    const newCells = [...fresh.querySelectorAll('tr')].map((tr) => tr.children.length);
    if (oldCells.join() !== newCells.join()) return false;
    const oldTds = dom.querySelectorAll('th, td');
    const newTds = fresh.querySelectorAll('th, td');
    oldTds.forEach((cell, k) => {
      if (!cell.contains(active)) cell.innerHTML = newTds[k].innerHTML;
    });
    return true;
  }

  /** Its own clicks are its own: the editor does not move the caret for them. */
  ignoreEvent(): boolean {
    return true;
  }
}

function build(state: EditorState, modeOf: (s: EditorState) => EditorMode): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const doc = state.doc;
  const mode = modeOf(state);
  for (const { first, last } of drawnTables(state, mode)) {
    const from = doc.line(first).from;
    const to = doc.line(last).to;
    builder.add(from, to, Decoration.replace({
      widget: new TableWidget(doc.sliceString(from, to), last - first, mode === 'preview'),
      block: true,
    }));
  }
  return builder.finish();
}

/** The editor's mode, for the cell editor (tableExtension provides it). */
const modeFacet = Facet.define<(s: EditorState) => EditorMode, (s: EditorState) => EditorMode>({
  combine: (values) => values[0] ?? (() => 'hybrid'),
});

/**
 * Preview's in-place cell editing: a text field in the cell the caret is in,
 * whatever put the caret there. Each keystroke writes the cell's text into
 * the note (its pipes escaped); the table around it is patched, not rebuilt.
 */
const cellEditorPlugin = ViewPlugin.fromClass(class {
    input: HTMLInputElement | null = null;
    place: { first: number; row: number; col: number } | null = null;

    constructor(readonly view: EditorView) {}

    get modeOf(): (s: EditorState) => EditorMode {
      return this.view.state.facet(modeFacet);
    }

    update(u: ViewUpdate) {
      const modeOf = this.modeOf;
      if (!u.selectionSet && !u.docChanged && !u.viewportChanged
        && modeOf(u.startState) === modeOf(u.state)) return;
      // After the update: the drawn tables are in the DOM by then.
      queueMicrotask(() => this.follow());
    }

    /** Open the field where the caret is, if that is inside a drawn table. */
    follow() {
      const view = this.view;
      const at = tableCellAt(view.state, this.modeOf(view.state), view.state.selection.main.head);
      // No cell is edited in a note this reader may only read (lib/noteAccess).
      if (!at || view.state.readOnly) { this.close(); return; }
      const box = this.boxOf(at.first);
      if (!box) return;
      const same = this.input?.isConnected && this.place
        && this.place.first === at.first && this.place.row === at.row && this.place.col === at.col
        && box.contains(this.input);
      if (same) return;
      this.close();
      const cell = domRow(box, at.row)?.children[at.col] as HTMLElement | undefined;
      if (!cell) return;
      this.open(cell, at.first, at.row, at.col);
    }

    boxOf(first: number): HTMLElement | null {
      const from = this.view.state.doc.line(first).from;
      for (const box of this.view.contentDOM.querySelectorAll<HTMLElement>('.cm-md-table')) {
        if (this.view.posAtDOM(box) === from) return box;
      }
      return null;
    }

    /** The row's line, and the table's lines, as the document has them now. */
    lines(first: number, row: number) {
      const doc = this.view.state.doc;
      const t = drawnTables(this.view.state, this.modeOf(this.view.state)).find((d) => d.first === first);
      if (!t) return null;
      const line = doc.line(Math.min(first + row, doc.lines));
      return { t, line, cols: cellSpans(doc.line(first).text).length };
    }

    open(cell: HTMLElement, first: number, row: number, col: number) {
      const at = this.lines(first, row);
      if (!at) return;
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'cm-md-table-input';
      input.value = cellValue(at.line.text, col);
      input.setAttribute('aria-label', row === 0
        ? t('table.columnHeading', { column: col + 1 })
        : t('table.rowColumn', { row: row - 1, column: col + 1 }));
      input.addEventListener('input', () => this.write(input.value));
      input.addEventListener('keydown', (e) => this.key(e));
      input.addEventListener('blur', () => {
        // Moving to another cell opens a field there, which closes this one.
        setTimeout(() => { if (this.input === input) this.close(); }, 0);
      });
      cell.replaceChildren(input);
      this.input = input;
      this.place = { first, row, col };
      input.focus({ preventScroll: false });
      input.setSelectionRange(input.value.length, input.value.length);
    }

    /** Back to the drawn cell, from the note's text. */
    close() {
      const input = this.input;
      this.input = null;
      this.place = null;
      if (!input?.isConnected) return;
      const cell = input.parentElement;
      const box = input.closest<HTMLElement>('.cm-md-table');
      if (!cell || !box) return;
      const doc = this.view.state.doc;
      const first = doc.lineAt(this.view.posAtDOM(box)).number;
      const t = drawnTables(this.view.state, this.modeOf(this.view.state)).find((d) => d.first === first);
      if (!t) return;
      const fresh = document.createElement('div');
      fresh.innerHTML = sanitizeHtml(renderMarkdown(doc.sliceString(doc.line(t.first).from, doc.line(t.last).to)));
      const { row, col } = cellPlace(cell);
      const drawn = domRow(fresh, row)?.children[col];
      cell.innerHTML = drawn ? drawn.innerHTML : '';
    }

    write(value: string) {
      if (!this.place || this.view.state.readOnly) return;
      const { first, row, col } = this.place;
      const at = this.lines(first, row);
      if (!at) return;
      const change = setCellChange(at.line.from, at.line.text, col, value);
      // The caret stays in this cell (a short row gains cells first), so
      // follow() keeps this field.
      const row2 = this.view.state.update({ changes: change }).state.doc.lineAt(at.line.from);
      this.view.dispatch({
        changes: change,
        selection: { anchor: row2.from + cellCaret(row2.text, col) },
        userEvent: 'input.type',
      });
    }

    /** Put the caret in a cell; follow() opens the field there. */
    goTo(first: number, row: number, col: number, extra?: { changes: { from: number; insert: string } }) {
      const doc = extra ? this.view.state.update(extra).state.doc : this.view.state.doc;
      const line = doc.line(Math.min(first + row, doc.lines));
      this.view.dispatch({
        ...(extra ?? {}),
        selection: { anchor: line.from + cellCaret(line.text, col) },
        scrollIntoView: true,
      });
    }

    /** Leave the table: the caret after it (or before), in the editor. */
    leave(where: 'after' | 'before', removeRow?: { from: number; to: number }) {
      const place = this.place;
      if (!place) return;
      const doc = this.view.state.doc;
      const t = this.lines(place.first, 0)?.t;
      this.close();
      if (!t) return;
      if (where === 'before') {
        this.view.dispatch({ selection: { anchor: doc.line(t.first).from }, scrollIntoView: true });
      } else if (removeRow) {
        // The empty last row goes and its line is the empty one after the table.
        this.view.dispatch({ changes: removeRow, selection: { anchor: removeRow.from }, scrollIntoView: true });
      } else {
        this.view.dispatch({ selection: { anchor: doc.line(t.last).to }, scrollIntoView: true });
      }
      this.view.focus();
    }

    key(e: KeyboardEvent) {
      const place = this.place;
      if (!place || e.isComposing) return;
      // Handled keys stop here: Escape would close the note window too.
      if (['Tab', 'Enter', 'Escape', 'ArrowUp', 'ArrowDown'].includes(e.key)) e.stopPropagation();
      const at = this.lines(place.first, place.row);
      if (!at) return;
      const { t, line, cols } = at;
      const doc = this.view.state.doc;
      const bodyRows = t.last - t.first - 1;
      const lastRow = bodyRows > 0 ? t.last - t.first : 0;
      const nextRow = (row: number) => (row === 0 ? (bodyRows > 0 ? 2 : -1) : row + 1 <= lastRow ? row + 1 : -1);
      const prevRow = (row: number) => (row === 2 ? 0 : row > 2 ? row - 1 : -1);
      const addRow = (col: number) => {
        const lastLine = doc.line(t.last);
        this.goTo(place.first, lastRow === 0 ? 2 : lastRow + 1, col, {
          changes: { from: lastLine.to, insert: '\n' + blankRowFor(doc.line(t.first).text) },
        });
      };
      if (e.key === 'Tab' && !e.shiftKey) {
        e.preventDefault();
        if (place.col + 1 < cols) this.goTo(place.first, place.row, place.col + 1);
        else if (nextRow(place.row) > 0) this.goTo(place.first, nextRow(place.row), 0);
        else addRow(0);
      } else if (e.key === 'Tab') {
        e.preventDefault();
        if (place.col > 0) this.goTo(place.first, place.row, place.col - 1);
        else if (prevRow(place.row) >= 0) this.goTo(place.first, prevRow(place.row), cols - 1);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (nextRow(place.row) > 0) this.goTo(place.first, nextRow(place.row), place.col);
        else if (place.row >= 2 && isEmptyTableRow(line.text)) {
          // An empty last row: the table ends, as an empty list item ends a list.
          this.leave('after', { from: line.from, to: line.to });
        } else addRow(0);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (nextRow(place.row) > 0) this.goTo(place.first, nextRow(place.row), place.col);
        else this.leave('after');
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (prevRow(place.row) >= 0) this.goTo(place.first, prevRow(place.row), place.col);
        else this.leave('before');
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.leave('after');
      }
    }

    destroy() {
      this.input = null;
      this.place = null;
    }
});

/** Typing at a drawn table's edge in Preview: the text goes on its own line,
 *  not into the first or last row. */
function edgeInput(modeOf: (s: EditorState) => EditorMode) {
  return EditorView.inputHandler.of((view, from, to, text) => {
    if (from !== to || text.includes('\n')) return false;
    const edge = atDrawnTableEdge(view.state, modeOf(view.state), from);
    if (!edge) return false;
    const insert = edge === 'end' ? '\n' + text : text + '\n';
    view.dispatch({
      changes: { from, insert },
      selection: { anchor: edge === 'end' ? from + insert.length : from + text.length },
      userEvent: 'input.type',
    });
    return true;
  });
}

export function tableExtension(modeOf: (s: EditorState) => EditorMode): Extension {
  return [
    StateField.define<DecorationSet>({
      create: (state) => build(state, modeOf),
      update(value, tr) {
        // As the math blocks: the document, the line being edited (the caret's
        // line, while focused) and the mode decide it, not every caret move.
        if (tr.docChanged
          || revealLineOf(tr.startState) !== revealLineOf(tr.state)
          || modeOf(tr.startState) !== modeOf(tr.state)) {
          return build(tr.state, modeOf);
        }
        return value;
      },
      provide: (f) => EditorView.decorations.from(f),
    }),
    modeFacet.of(modeOf),
    cellEditorPlugin,
    edgeInput(modeOf),
  ];
}
