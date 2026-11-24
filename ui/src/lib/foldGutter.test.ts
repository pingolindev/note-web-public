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

import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { LanguageDescription, codeFolding, ensureSyntaxTree, foldEffect, foldable } from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import { foldCaretRange, foldOnLine } from './foldGutter';

/**
 * Which lines get a fold caret (lib/foldGutter).
 *
 * A report showing the heading "Features" over the plain
 * line "Autocorrect", both with a caret: "In note, the collapse caret is
 * reproduced on elements below that shouldn't have the caret."
 */

// The editor's language setup (NoteEditor), with the ```js language loaded up
// front instead of on first sight.
const lang = markdown({
  base: markdownLanguage,
  codeLanguages: [LanguageDescription.of({ name: 'javascript', alias: ['js'], support: javascript() })],
  addKeymap: false,
});

function open(doc: string): EditorState {
  const state = EditorState.create({ doc, extensions: [lang, codeFolding()] });
  ensureSyntaxTree(state, state.doc.length, 5000);
  return state;
}

/** Line numbers that get a caret. */
function caretLines(state: EditorState): number[] {
  const out: number[] = [];
  for (let n = 1; n <= state.doc.lines; n++) {
    if (foldCaretRange(state, state.doc.line(n).from)) out.push(n);
  }
  return out;
}

/** Line numbers foldable() alone calls foldable: what the gutter showed before. */
function foldableLines(state: EditorState): number[] {
  const out: number[] = [];
  for (let n = 1; n <= state.doc.lines; n++) {
    const line = state.doc.line(n);
    if (foldable(state, line.from, line.to)) out.push(n);
  }
  return out;
}

const EVERY_BLOCK = [
  '# Features', //       1
  'Autocorrect', //      2  paragraph of three lines
  'Suggestions', //      3
  'Languages', //        4
  '', //                 5
  '# Notes', //          6
  '> quoted one', //     7  quote of two lines
  '> quoted two', //     8
  '', //                 9
  '| a | b |', //        10 table
  '|---|---|', //        11
  '| 1 | 2 |', //        12
  '', //                 13
  '```js', //            14 code block
  'function f() {', //   15
  '  return 1;', //      16
  '}', //                17
  '```', //              18
  '', //                 19
  '- item one', //       20 list item of two lines
  '  more of it', //     21
  '', //                 22
  'Plain text', //       23 paragraph of two lines
  'that goes on', //     24
].join('\n');

describe('fold carets', () => {
  it("the owner's note: only the heading, not the line under it", () => {
    const state = open('# Features\nAutocorrect\nSuggestions');
    // What put the second caret there: lang-markdown folds the paragraph.
    expect(foldableLines(state)).toEqual([1, 2]);
    expect(caretLines(state)).toEqual([1]);
  });

  it('a heading and a code fence get one; a paragraph, quote, table, code line or list item does not', () => {
    const state = open(EVERY_BLOCK);
    // Without the filter: the paragraphs, the quote, the table and the
    // function's braces all fold. (The list item too; it was filtered before.)
    expect(foldableLines(state)).toEqual([1, 2, 6, 7, 10, 14, 15, 20, 23]);
    expect(caretLines(state)).toEqual([1, 6, 14]);
  });

  it("a heading's caret folds its section; a fence's folds the block", () => {
    const state = open(EVERY_BLOCK);
    const line = (n: number) => state.doc.line(n);
    expect(foldCaretRange(state, line(1).from)).toEqual({ from: line(1).to, to: line(4).to });
    expect(foldCaretRange(state, line(14).from)).toEqual({ from: line(14).to, to: line(18).to });
  });

  it('setext headings, trailing spaces and a heading in a quote', () => {
    expect(caretLines(open('Title\n===\ntext\nmore'))).toEqual([1]);
    expect(caretLines(open('# Features   \nAutocorrect\nmore'))).toEqual([1]);
    expect(caretLines(open('> # Quoted\n> body\n> more'))).toEqual([1]);
    expect(caretLines(open('> plain\n> body'))).toEqual([]);
  });

  it('list lines never get one, but a code fence inside a list item does', () => {
    expect(caretLines(open('- # Heading\n  text\n  more'))).toEqual([]);
    expect(caretLines(open('1. item\n   more\n2. next'))).toEqual([]);
    expect(caretLines(open('- item\n\n  ```\n  code\n  ```'))).toEqual([3]);
  });

  it('nothing under it, no caret: a heading right before another, a fence alone, an empty note', () => {
    expect(caretLines(open('# A\n# B'))).toEqual([]);
    expect(caretLines(open('```'))).toEqual([]);
    expect(caretLines(open(''))).toEqual([]);
  });

  it('the closed caret: a fold is found anywhere on its line, not at its first character', () => {
    let state = open('# Features\nAutocorrect\nSuggestions\n# Notes\ntext');
    const range = foldCaretRange(state, 0)!;
    state = state.update({ effects: foldEffect.of(range) }).state;
    // Folded, the heading and its section are one line block on screen.
    expect(foldOnLine(state, 0, range.to)).toEqual(range);
    expect(foldOnLine(state, 0, state.doc.line(1).to)).toEqual(range);
    // The old gutter asked about [0, 0] only, where the fold is not.
    expect(foldOnLine(state, 0, 0)).toBeNull();
    // The next heading does not show the previous one's fold.
    const notes = state.doc.line(4);
    expect(foldOnLine(state, notes.from, notes.to)).toBeNull();
  });
});
