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
import { EditorSelection, EditorState } from '@codemirror/state';
import { Decoration } from '@codemirror/view';
import {
  blockScanCache, buildDecorations, editorFocusEffect, revealLineExtension, revealLineOf,
} from './markdownDecorations';

/**
 * Which line Hybrid shows as raw markdown (nextRevealLine).
 *
 * A note that starts with markdown, such as a checkbox, opens with its first
 * line rendered. A line shows its markdown only once the cursor is put in it
 * or it is tapped. Text selected on a checkbox line keeps its selection
 * handles on a phone.
 */
const DOC = '- [ ] one\nplain two\n- [ ] three';

const open = () => EditorState.create({ doc: DOC, extensions: revealLineExtension });
const focus = (s: EditorState, on = true) => s.update({ effects: editorFocusEffect.of(on) }).state;
const select = (s: EditorState, anchor: number, head = anchor) =>
  s.update({ selection: EditorSelection.single(anchor, head) }).state;
const lineStart = (s: EditorState, n: number) => s.doc.line(n).from;

/** Line numbers that carry a replace widget (the checkbox) in hybrid mode. */
function linesWithWidgets(state: EditorState): number[] {
  blockScanCache.doc = null;
  blockScanCache.scan = null;
  const view = { state, visibleRanges: [{ from: 0, to: state.doc.length }] } as never;
  const out = new Set<number>();
  const iter = buildDecorations(view, 'hybrid').iter();
  while (iter.value) {
    if (iter.value.spec.widget && iter.from < iter.to) out.add(state.doc.lineAt(iter.from).number);
    iter.next();
  }
  return [...out].sort();
}

describe('the line hybrid reveals', () => {
  beforeEach(() => { blockScanCache.doc = null; blockScanCache.scan = null; });

  it('a note that has just opened reveals nothing, so a checkbox on line 1 renders', () => {
    const s = open();
    expect(s.selection.main.head).toBe(0);
    expect(revealLineOf(s)).toBeNull();
    expect(linesWithWidgets(s)).toEqual([1, 3]);
  });

  it('a tap (focus with a caret) reveals that line, and only that one', () => {
    const s = focus(select(open(), lineStart(open(), 3) + 2));
    expect(revealLineOf(s)).toBe(3);
    expect(linesWithWidgets(s)).toEqual([1]);
  });

  it('a caret moving while focused takes the reveal with it', () => {
    let s = focus(select(open(), 0));
    expect(revealLineOf(s)).toBe(1);
    s = select(s, lineStart(s, 2) + 1);
    expect(revealLineOf(s)).toBe(2);
    expect(linesWithWidgets(s)).toEqual([1, 3]);
  });

  it('losing focus renders every line again', () => {
    let s = focus(select(open(), 0));
    s = focus(s, false);
    expect(revealLineOf(s)).toBeNull();
    expect(linesWithWidgets(s)).toEqual([1, 3]);
  });

  it('a highlight on a checkbox line leaves that line rendered (no DOM swap under a long press)', () => {
    // Caret on line 2, then a word on line 3 is selected.
    let s = focus(select(open(), lineStart(open(), 2)));
    const from = lineStart(s, 3) + 6;
    s = select(s, from, from + 5);
    expect(s.sliceDoc(from, from + 5)).toBe('three');
    expect(revealLineOf(s)).toBe(2);
    expect(linesWithWidgets(s)).toEqual([1, 3]);
  });

  it('a highlight made before any caret (long press on a just-opened note) reveals nothing', () => {
    let s = select(open(), lineStart(open(), 3) + 6, lineStart(open(), 3) + 11);
    s = focus(s);
    expect(revealLineOf(s)).toBeNull();
    expect(linesWithWidgets(s)).toEqual([1, 3]);
  });

  it('a highlight keeps the revealed line through edits above it', () => {
    let s = focus(select(open(), lineStart(open(), 2)));
    s = select(s, lineStart(s, 3) + 6, lineStart(s, 3) + 11);
    s = s.update({ changes: { from: 0, insert: 'new first line\n' } }).state;
    expect(s.doc.line(3).text).toBe('plain two');
    expect(revealLineOf(s)).toBe(3);
  });

  it('typing over a highlight collapses it, and the caret line is revealed', () => {
    let s = focus(select(open(), lineStart(open(), 2)));
    const from = lineStart(s, 3) + 6;
    s = select(s, from, from + 5);
    s = s.update({ changes: { from, to: from + 5, insert: 'x' }, selection: { anchor: from + 1 } }).state;
    expect(revealLineOf(s)).toBe(3);
  });

  it('a state without the fields keeps the old rule (the caret line)', () => {
    const s = EditorState.create({ doc: DOC, selection: { anchor: lineStart(open(), 3) } });
    expect(revealLineOf(s)).toBe(3);
    expect(Decoration.none.size).toBe(0);
  });
});
