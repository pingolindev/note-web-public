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

import { describe, it, expect } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import { indentSpec } from './listIndent';

/** Indents (1) or outdents (-1) the selected lines, and gives the text back. */
function run(doc: string, dir: 1 | -1, anchor: number, head = anchor): string {
  const state = EditorState.create({ doc, selection: EditorSelection.single(anchor, head) });
  const spec = indentSpec(state, dir);
  return spec ? state.update(spec).state.doc.toString() : doc;
}
const at = (doc: string, needle: string) => doc.indexOf(needle);

describe('indent', () => {
  it('a checkbox nests one level under the item above (two spaces, inside the three-space list rule)', () => {
    const doc = '- [ ] milk\n- [ ] oat';
    expect(run(doc, 1, at(doc, 'oat'))).toBe('- [ ] milk\n  - [ ] oat');
  });

  it('under a numbered item, by its marker width', () => {
    const doc = '1. eggs\n- free range';
    expect(run(doc, 1, at(doc, 'free'))).toBe('1. eggs\n   - free range');
  });

  it('a nested item does not go deeper: four spaces would stop being a list item everywhere', () => {
    const doc = '- [ ] milk\n  - [ ] oat';
    expect(run(doc, 1, at(doc, 'oat'))).toBe(doc);
  });

  it('with no item above to nest under, an item still moves in one level', () => {
    const doc = 'Shopping\n- [ ] milk';
    expect(run(doc, 1, at(doc, 'milk'))).toBe('Shopping\n  - [ ] milk');
    expect(run('1. first', 1, 4)).toBe('  1. first');
  });

  it('a selected block of items moves together', () => {
    const doc = '- a\n- b\n- c';
    expect(run(doc, 1, at(doc, 'b'), at(doc, 'c'))).toBe('- a\n  - b\n  - c');
  });

  it('a plain line moves two spaces, as Tab always did; blank lines are left alone', () => {
    const doc = 'one\n\ntwo';
    expect(run(doc, 1, 0, doc.length)).toBe('  one\n\n  two');
  });
});

describe('outdent', () => {
  it('a nested item goes back to the top', () => {
    const doc = '1. eggs\n   - free range';
    expect(run(doc, -1, at(doc, 'free'))).toBe('1. eggs\n- free range');
  });

  it('a top-level item stays where it is', () => {
    const doc = '- [ ] milk';
    expect(run(doc, -1, at(doc, 'milk'))).toBe(doc);
  });

  it('a plain line loses up to two spaces, or one tab', () => {
    expect(run('    text', -1, 6)).toBe('  text');
    expect(run(' text', -1, 3)).toBe('text');
    expect(run('\ttext', -1, 3)).toBe('text');
  });
});

describe('a sub-item is drawn indented in the editor', () => {
  it('its line carries cm-md-nested; the item above does not', async () => {
    const { buildDecorations, blockScanCache } = await import('./markdownDecorations');
    blockScanCache.doc = null;
    blockScanCache.scan = null;
    const state = EditorState.create({ doc: '- [ ] milk\n  - [ ] oat\n- bread\n  - rye\n1. one\n   2. two' });
    const view = { state, visibleRanges: [{ from: 0, to: state.doc.length }] } as never;
    const nested = new Set<number>();
    const iter = buildDecorations(view, 'preview').iter();
    while (iter.value) {
      if (iter.value.spec.class === 'cm-md-nested') nested.add(state.doc.lineAt(iter.from).number);
      iter.next();
    }
    expect([...nested].sort()).toEqual([2, 4, 6]);
  });
});
