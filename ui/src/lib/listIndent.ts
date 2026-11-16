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

import { ChangeSpec, EditorState, Text, TransactionSpec } from '@codemirror/state';

/**
 * Indent and Outdent: the toolbar's buttons, and Tab / Shift-Tab.
 *
 * A phone has no Tab key, so before the buttons a note on a phone could not be
 * indented at all. And on a list item Tab did nothing visible: two spaces went
 * in front of "- [ ] ", the checkbox drawing covered them, and a second Tab
 * made four, which no list rule in the app reads (they all stop at three
 * spaces, as CommonMark's top level does), so the item fell back to raw text.
 *
 * A list item (bullet, number, checkbox) now nests one level under the item
 * above it, as Google Keep's checklists do, by that item's marker width: two
 * spaces under "- ", three under "1. ". That stays inside the three-space rule
 * everything else uses (the editor, the cards, the phone apps), so a nested
 * item is still a list item everywhere. Outdent takes it back to the top.
 * Any other line moves by two spaces, as Tab always did there.
 */

const LIST_LINE = /^( {0,3})([-*+]|\d{1,9}[.)]) (?:\[[ xX]\] )?/;

/** Leading spaces a child of this top-level item needs: its marker's width, at most three. */
function childIndent(parentText: string): number {
  const m = parentText.match(/^([-*+]|\d{1,9}[.)]) /);
  return m ? Math.min(3, m[0].length) : 2;
}

/**
 * The indent list line `n` gets from Indent (dir 1) or Outdent (dir -1), or
 * null when line `n` is not a list item.
 */
export function listIndentTarget(doc: Text, n: number, dir: 1 | -1): number | null {
  const m = doc.line(n).text.match(LIST_LINE);
  if (!m) return null;
  const current = m[1].length;
  if (dir < 0) return 0;
  // Already nested: one level is what the app's list rules read.
  if (current > 0) return current;
  // Under the nearest top-level item above, in the same run of list lines.
  // With none (the first item, or one under a plain line), it still moves in
  // one level: the button doing nothing at all read as broken.
  for (let i = n - 1; i >= 1; i--) {
    const text = doc.line(i).text;
    const above = text.match(LIST_LINE);
    if (!above) break;
    if (above[1].length === 0) return childIndent(text);
  }
  return 2;
}

/** The lines the selection touches, top to bottom. */
function selectedLines(state: EditorState): number[] {
  const out = new Set<number>();
  for (const r of state.selection.ranges) {
    const last = state.doc.lineAt(r.to).number;
    for (let n = state.doc.lineAt(r.from).number; n <= last; n++) out.add(n);
  }
  return [...out].sort((a, b) => a - b);
}

/**
 * Indent (dir 1) or outdent (dir -1) every line the selection touches. Each
 * target is worked out against the document as it was, so a block of items
 * moves together: the second item nests under the first's old position.
 */
export function indentSpec(state: EditorState, dir: 1 | -1): TransactionSpec | null {
  const doc = state.doc;
  const changes: ChangeSpec[] = [];
  for (const n of selectedLines(state)) {
    const line = doc.line(n);
    const lead = line.text.match(/^[ \t]*/)![0];
    const target = listIndentTarget(doc, n, dir);
    if (target !== null) {
      const current = lead.length;
      if (target !== current) changes.push({ from: line.from, to: line.from + current, insert: ' '.repeat(target) });
      continue;
    }
    if (line.text.trim() === '') continue;
    if (dir > 0) {
      changes.push({ from: line.from, insert: '  ' });
    } else if (lead.length) {
      // One tab, or up to two spaces.
      const cut = lead[0] === '\t' ? 1 : Math.min(2, lead.match(/^ */)![0].length);
      if (cut) changes.push({ from: line.from, to: line.from + cut });
    }
  }
  if (!changes.length) return null;
  return { changes, userEvent: dir > 0 ? 'input.indent' : 'delete.dedent' };
}
