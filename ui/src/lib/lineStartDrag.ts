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
 * A drag that starts at the visible start of a drawn line and reaches another
 * line starts at that line's true start: its hidden `# ` or `- [ ] ` with it.
 *
 * In hybrid mode, lines copied and pasted could come out without
 * the first line's markdown. A hidden marker has no width to
 * press on, so a press at the start of a drawn line lands after
 * it, and a selection's start stays where the press landed even
 * once its lines show their markdown (selectedLinesOf): lines
 * dragged from there were copied without the first line's
 * marker.
 *
 * A click there still puts the caret after the marker, and a selection within
 * that line still starts after it: only a drag onto other lines takes the
 * marker in, and the marker is on screen by then. Hybrid only, and only where
 * a selection's lines show their markdown (revealSelectedLinesFacet), so no
 * marker is ever selected unseen. A mouse press only: on a phone the handles
 * reach the marker once the line shows it.
 */
import { EditorSelection, type EditorState, type Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import type { EditorMode } from '../stores/settings';
import { hiddenLineStartEnd, revealLineOf, revealSelectedLinesFacet, selectedLinesOf } from './markdownDecorations';

export function lineStartDrag(modeOf: (state: EditorState) => EditorMode): Extension {
  return EditorView.mouseSelectionStyle.of((view, event) => {
    if (event.button !== 0 || event.detail !== 1) return null;
    if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return null;
    const state = view.state;
    if (modeOf(state) !== 'hybrid' || !state.facet(revealSelectedLinesFacet)) return null;
    const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
    if (pos === null) return null;
    const line = state.doc.lineAt(pos);
    // A line shown as text has its marker on screen to press on.
    const selected = selectedLinesOf(state);
    if (revealLineOf(state) === line.number
      || (selected !== null && line.number >= selected.from && line.number <= selected.to)) return null;
    if (hiddenLineStartEnd(state.doc, line.number) !== pos) return null;
    let lineStart = line.from;
    let markerEnd = pos;
    return {
      get(cur) {
        const head = view.posAtCoords({ x: cur.clientX, y: cur.clientY }, false);
        const doc = view.state.doc;
        const sameLine = doc.lineAt(head).number === doc.lineAt(lineStart).number;
        return EditorSelection.create([EditorSelection.range(sameLine ? markerEnd : lineStart, head)]);
      },
      update(update) {
        if (update.docChanged) {
          lineStart = update.changes.mapPos(lineStart);
          markerEnd = update.changes.mapPos(markerEnd, 1);
        }
        return false;
      },
    };
  });
}
