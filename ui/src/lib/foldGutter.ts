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
 * The fold carets in the note editor's gutter.
 *
 * A caret goes on a heading, where it folds the heading's section, and on the
 * opening fence of a code block, where it folds the block. No other line gets
 * one. foldable() alone would put far more in the gutter: lang-markdown folds
 * every block that runs over more than one line, from the end of its first
 * line, so a paragraph whose lines follow one another, a quote and a table each
 * got a caret on their first line. One report was of a heading with a caret
 * on the plain line under it: "the collapse caret is reproduced on elements
 * below that shouldn't have the caret". A list item would get one on every
 * bullet, and the language of a ```js block folds the braces inside it.
 *
 * A fold, however it was made, shows a closed caret on the line it starts on,
 * and a click there opens it again. The stock fold gutter looks for folds
 * across the whole line; looking only at the line's first character missed
 * every one, since a fold starts at the end of its first line.
 */

import { RangeSet, RangeSetBuilder, type EditorState } from '@codemirror/state';
import { EditorView, GutterMarker, ViewPlugin, type ViewUpdate, gutter } from '@codemirror/view';
import { foldable, foldedRanges, foldEffect, syntaxTree, unfoldEffect } from '@codemirror/language';
import { t } from './i18n';

type Range = { from: number; to: number };

/** A list line never gets a caret, whatever the parser says about it. */
const LIST_LINE = /^\s*([-*+]|\d+\.)\s/;

const HEADING = /^(?:ATX|Setext)Heading[1-6]$/;

/** True when a heading or a fenced code block begins on the line [from, to]. */
function opensHeadingOrFence(state: EditorState, from: number, to: number): boolean {
  // From the end of the line out: every node met before one that starts on an
  // earlier line begins on this one. lang-markdown finds headings the same way.
  let node = syntaxTree(state).resolveInner(to, -1);
  while (node.from >= from) {
    if (node.name === 'FencedCode' || HEADING.test(node.name)) return true;
    if (!node.parent) break;
    node = node.parent;
  }
  return false;
}

/**
 * What the caret on the line starting at `lineFrom` folds, or null when the
 * line has no caret: it is not a heading or a code block's opening fence, or
 * there is nothing under it to fold.
 */
export function foldCaretRange(state: EditorState, lineFrom: number): Range | null {
  const line = state.doc.lineAt(lineFrom);
  if (LIST_LINE.test(line.text) || !opensHeadingOrFence(state, line.from, line.to)) return null;
  return foldable(state, line.from, line.to);
}

/** The fold drawn on the line block [from, to]: the first that starts in it. */
export function foldOnLine(state: EditorState, from: number, to: number): Range | null {
  let found: Range | null = null;
  foldedRanges(state).between(from, to, (a, b) => {
    if (!found || found.from > a) found = { from: a, to: b };
  });
  return found;
}

class ChevronMarker extends GutterMarker {
  constructor(private isOpen: boolean) { super(); }
  eq(other: GutterMarker) {
    return other instanceof ChevronMarker && other.isOpen === this.isOpen;
  }
  toDOM() {
    const span = document.createElement('span');
    span.className = `cm-md-foldmarker ${this.isOpen ? 'open' : 'closed'}`;
    span.setAttribute('aria-label', this.isOpen ? t('editor.fold') : t('editor.unfold'));
    span.innerHTML =
      '<svg width="9" height="9" viewBox="0 0 9 9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="3,1.5 6.5,4.5 3,7.5"/></svg>';
    return span;
  }
}

/** The editor's fold gutter. Needs codeFolding() for the folds themselves. */
export function foldCaretGutter() {
  const canFold = new ChevronMarker(true);
  const canUnfold = new ChevronMarker(false);

  const markersPlugin = ViewPlugin.fromClass(
    class {
      markers: RangeSet<GutterMarker>;
      constructor(view: EditorView) {
        this.markers = this.build(view);
      }
      update(update: ViewUpdate) {
        // NOT on a bare selection change: nothing build() reads depends on
        // where the cursor is, and rebuilding on every arrow key would redo the
        // whole screenful for nothing. A selection that moves into a fold does
        // open it, and that shows here as a new set of folded ranges.
        //
        // The syntax tree also changes on its own: the parser finishes a long
        // note in the background, and a code block's language arrives later.
        if (
          update.docChanged ||
          update.viewportChanged ||
          foldedRanges(update.startState) !== foldedRanges(update.state) ||
          syntaxTree(update.startState) !== syntaxTree(update.state)
        ) {
          this.markers = this.build(update.view);
        }
      }
      build(view: EditorView): RangeSet<GutterMarker> {
        const builder = new RangeSetBuilder<GutterMarker>();
        for (const block of view.viewportLineBlocks) {
          if (foldOnLine(view.state, block.from, block.to)) {
            builder.add(block.from, block.from, canUnfold);
          } else if (foldCaretRange(view.state, block.from)) {
            builder.add(block.from, block.from, canFold);
          }
        }
        return builder.finish();
      }
    },
  );

  return [
    markersPlugin,
    gutter({
      class: 'cm-foldGutter',
      markers: (view) => view.plugin(markersPlugin)?.markers ?? RangeSet.empty,
      initialSpacer: () => canFold,
      domEventHandlers: {
        // A click opens the fold on this line, or folds what its caret folds.
        // Next to a line without a caret it does nothing.
        click(view, line) {
          const folded = foldOnLine(view.state, line.from, line.to);
          if (folded) {
            view.dispatch({ effects: unfoldEffect.of(folded) });
            return true;
          }
          const range = foldCaretRange(view.state, line.from);
          if (range) {
            view.dispatch({ effects: foldEffect.of(range) });
            return true;
          }
          return false;
        },
      },
    }),
  ];
}
