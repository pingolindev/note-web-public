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

import { EditorView } from '@codemirror/view';

/**
 * The colour of selected text in the note editor.
 *
 * CodeMirror's base theme paints the selection of a focused editor #d7d4f0
 * through `&light.cm-focused > .cm-scroller > .cm-selectionLayer
 * .cm-selectionBackground`. That selector outranks `&.cm-focused
 * .cm-selectionBackground`, so the app's colour applied only while the editor
 * was unfocused, and #d7d4f0 is a light-theme colour CodeMirror uses whatever
 * the app's theme is: in dark mode, selected text was near-white on near-white.
 * Our rule wins only by matching that selector, and comes later.
 *
 * The share of accent is chosen for both themes at once (selectionColours.test.ts
 * holds it to the theme's real tokens): text stays well above 4.5:1 on it, and
 * the highlight stays visible against the page.
 */
export const SELECTION_ACCENT_PERCENT = 30;

export const SELECTION_SELECTOR =
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground';

export const selectionTheme = EditorView.theme({
  [SELECTION_SELECTOR]: {
    background: `color-mix(in srgb, var(--accent-color) ${SELECTION_ACCENT_PERCENT}%, transparent)`,
  },
});
