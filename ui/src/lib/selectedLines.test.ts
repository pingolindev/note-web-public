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

import { describe, it, expect, beforeEach } from 'vitest';
import { EditorSelection, EditorState, Text } from '@codemirror/state';
import {
  atomicRangesOf, blockScanCache, buildDecorations, editorFocusEffect, hiddenLineStartEnd, revealLineExtension,
  revealSelectedLinesFacet, sameSelectedLines, selectedLinesOf,
} from './markdownDecorations';

/**
 * The lines of a selection that Hybrid shows as raw markdown (selectedLinesOf).
 *
 * In hybrid mode, copying and pasting some lines lost the first line's
 * markdown. Now every highlighted line shows its markdown, as in
 * Obsidian, on phones too.
 * On by revealSelectedLinesFacet (NoteEditor turns it on); where it
 * is off, the rule of revealLine.test.ts holds alone.
 */
const DOC = '- [ ] one\nplain **two**\n- [ ] three\n```\ncode\n```\nlast';

const open = (fine = true) => EditorState.create({
  doc: DOC, extensions: [revealLineExtension, revealSelectedLinesFacet.of(fine)],
});
const focus = (s: EditorState, on = true) => s.update({ effects: editorFocusEffect.of(on) }).state;
const select = (s: EditorState, anchor: number, head = anchor) =>
  s.update({ selection: EditorSelection.single(anchor, head) }).state;
const lineStart = (s: EditorState, n: number) => s.doc.line(n).from;
const lineEnd = (s: EditorState, n: number) => s.doc.line(n).to;

/** Line numbers with markdown hidden or drawn as a widget in hybrid mode (a drawn line). */
function drawnLines(state: EditorState): number[] {
  blockScanCache.doc = null;
  blockScanCache.scan = null;
  const view = { state, visibleRanges: [{ from: 0, to: state.doc.length }] } as never;
  const out = new Set<number>();
  const iter = atomicRangesOf(buildDecorations(view, 'hybrid')).iter();
  while (iter.value) {
    out.add(state.doc.lineAt(iter.from).number);
    iter.next();
  }
  return [...out].sort((a, b) => a - b);
}

/** Each decoration on line n in hybrid mode, as `class@from-to` (columns). */
function decorationsOn(state: EditorState, n: number): string[] {
  blockScanCache.doc = null;
  blockScanCache.scan = null;
  const view = { state, visibleRanges: [{ from: 0, to: state.doc.length }] } as never;
  const line = state.doc.line(n);
  const out: string[] = [];
  buildDecorations(view, 'hybrid').between(line.from, line.to, (from, to, d) => {
    if (from >= line.from && from <= line.to) {
      out.push(`${d.spec.class ?? (d.spec.widget ? 'widget' : 'hidden')}@${from - line.from}-${to - line.from}`);
    }
  });
  return out;
}

/** Line numbers whose code fence is drawn as a fence (not shown as text). */
function hiddenFences(state: EditorState): number[] {
  blockScanCache.doc = null;
  blockScanCache.scan = null;
  const view = { state, visibleRanges: [{ from: 0, to: state.doc.length }] } as never;
  const out: number[] = [];
  const iter = buildDecorations(view, 'hybrid').iter();
  while (iter.value) {
    if (iter.value.spec.class === 'cm-md-codefence') out.push(state.doc.lineAt(iter.from).number);
    iter.next();
  }
  return out;
}

describe('the lines of a selection, in hybrid', () => {
  beforeEach(() => { blockScanCache.doc = null; blockScanCache.scan = null; });

  it('every line the selection covers shows its markdown; the others stay drawn', () => {
    // Caret on the last line, then lines 1-3 selected from the end of line 3 up.
    // (Line 4, a code block's opening fence, carries its copy button.)
    let s = focus(select(open(), lineStart(open(), 7)));
    expect(drawnLines(s)).toEqual([1, 2, 3, 4]);
    s = select(s, lineEnd(s, 3), 0);
    expect(selectedLinesOf(s)).toEqual({ from: 1, to: 3 });
    expect(drawnLines(s)).toEqual([4]);
  });

  it('a selection that ends at the start of a line leaves that line drawn', () => {
    const s = select(focus(select(open(), lineStart(open(), 7))), 0, lineStart(open(), 3));
    expect(selectedLinesOf(s)).toEqual({ from: 1, to: 2 });
    expect(drawnLines(s)).toEqual([3, 4]);
  });

  it('a selection reaching into a code block shows its fences', () => {
    const caret = focus(select(open(), lineStart(open(), 7)));
    expect(hiddenFences(caret)).toEqual([4, 6]);
    const s = select(caret, lineStart(caret, 3), lineStart(caret, 5) + 2);
    expect(selectedLinesOf(s)).toEqual({ from: 3, to: 5 });
    // The opening fence is selected and the closing one belongs to the block.
    expect(hiddenFences(s)).toEqual([]);
    expect(drawnLines(s)).toEqual([1, 2]);
  });

  it('a caret or no focus shows no selected lines', () => {
    let s = focus(select(open(), lineStart(open(), 2)));
    expect(selectedLinesOf(s)).toBeNull();
    s = focus(select(s, 0, lineEnd(s, 3)), false);
    expect(selectedLinesOf(s)).toBeNull();
    expect(drawnLines(s)).toEqual([1, 2, 3, 4]);
  });

  it('where the facet is off, the selected lines stay drawn', () => {
    let s = focus(select(open(false), lineStart(open(false), 7)));
    s = select(s, lineEnd(s, 3), 0);
    expect(selectedLinesOf(s)).toBeNull();
    expect(drawnLines(s)).toEqual([1, 2, 3, 4]);
  });

  it('a line shown as text keeps its formatting, and its markers show dimmed', () => {
    const doc = '# Trip\nplain **two**\n- [ ] three\nlast';
    const state = EditorState.create({ doc, extensions: [revealLineExtension, revealSelectedLinesFacet.of(true)] });
    const caret = focus(select(state, state.doc.line(4).from));
    expect(decorationsOn(caret, 1)).toEqual(['cm-md-h1@0-0', 'hidden@0-2']);
    expect(decorationsOn(caret, 3)).toEqual(['widget@0-6']);
    const all = select(caret, 0, state.doc.line(3).to);
    // The heading keeps its size and `# ` shows; bold stays bold with its `**`
    // showing; the checkbox is its text again.
    expect(decorationsOn(all, 1)).toEqual(['cm-md-h1@0-0', 'cm-md-syntax@0-2']);
    expect(decorationsOn(all, 2)).toEqual(['cm-md-syntax@6-8', 'cm-md-bold@8-11', 'cm-md-syntax@11-13']);
    expect(decorationsOn(all, 3)).toEqual(['cm-md-syntax@0-6']);
  });

  it('compares the selected lines, not where in them the selection ends', () => {
    const base = focus(select(open(), lineStart(open(), 7)));
    const a = select(base, 0, lineEnd(base, 2));
    const b = select(base, 1, lineEnd(base, 2) - 1);
    const c = select(base, 0, lineEnd(base, 3));
    expect(sameSelectedLines(a, b)).toBe(true);
    expect(sameSelectedLines(a, c)).toBe(false);
    expect(sameSelectedLines(base, base)).toBe(true);
  });
});

describe('where a drawn line\'s hidden start ends (lib/lineStartDrag presses there)', () => {
  beforeEach(() => { blockScanCache.doc = null; blockScanCache.scan = null; });

  it('after a heading\'s, a checkbox\'s, a bullet\'s and a quote\'s marker, and an escape', () => {
    const doc = Text.of(['# Trip', '- [ ] Tent', '> Leave by 8', 'plain', '\\# not a heading', '- item', '**bold** start']);
    const at = (n: number) => hiddenLineStartEnd(doc, n);
    const col = (n: number) => { const e = at(n); return e === null ? null : e - doc.line(n).from; };
    expect([col(1), col(2), col(3), col(4), col(5), col(6), col(7)]).toEqual([2, 6, 2, null, 1, 2, 2]);
  });
});
