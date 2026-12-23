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
import { unsentWords, wordsChanged } from './goneWords';

describe('words written here that the server never got', () => {
  it('are a title, a body or the text of a list item', () => {
    expect(wordsChanged({ title: 'A' }, { title: 'B' })).toBe(true);
    expect(wordsChanged({ body: 'one two' }, { body: 'one' })).toBe(true);
    expect(wordsChanged({ checklistItems: [{ text: 'milk' }, { text: 'bread' }] }, { checklistItems: [{ text: 'milk' }] })).toBe(true);
  });

  it('are never a tick, in a list or in the text', () => {
    expect(wordsChanged({ body: '- [x] milk' }, { body: '- [ ] milk' })).toBe(false);
    expect(wordsChanged({ checklistItems: [{ text: 'milk' }] }, { checklistItems: [{ text: 'milk' }] })).toBe(false);
  });

  it('count in full when there is nothing to measure them from', () => {
    expect(wordsChanged({ title: 'Plan' }, undefined)).toBe(true);
    expect(wordsChanged({}, undefined)).toBe(false);
  });

  it('come from a queued update only, never a create or a move that owes its sharing', () => {
    const base = { title: 'Plan', body: 'one' };
    const note = { title: 'Plan', body: 'one two' };
    expect(unsentWords({ op: 'update', note, base })).toBe(note);
    expect(unsentWords({ op: 'update', note: base, base })).toBeNull();
    expect(unsentWords({ op: 'create', note })).toBeNull();
    expect(unsentWords({ op: 'update', sharingOnly: true, note, base })).toBeNull();
    expect(unsentWords(null)).toBeNull();
  });
});
