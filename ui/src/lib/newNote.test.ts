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
import { boardWritten, dropOnClose, hasWords, newNoteItem, startingItems } from './newNote';

/** A new note is created at its first words and saved as it is written. */
describe('a new note', () => {
  it('counts as written once its title or body holds a word', () => {
    expect(hasWords({ title: '', body: '' })).toBe(false);
    expect(hasWords({ title: '  ', body: '\n ' })).toBe(false);
    expect(hasWords({ title: 'Shopping', body: '' })).toBe(true);
    expect(hasWords({ title: '', body: 'milk' })).toBe(true);
  });

  it('opens on a note that does not exist yet, in the notebook being looked at', () => {
    const n = newNoteItem('id-1', {}, 'nb-1');
    expect(n).toMatchObject({ id: 'id-1', title: '', body: '', noteType: 'text', version: 0, notebookId: 'nb-1', deleted: false });
    // As the composer did (`notebookId || selectedNotebook() || null`): a note's own
    // notebook wins, and none means the one being looked at.
    expect(newNoteItem('id-2', { notebookId: 'nb-2' }, 'nb-1').notebookId).toBe('nb-2');
    expect(newNoteItem('id-3', { notebookId: null }, 'nb-1').notebookId).toBe('nb-1');
    expect(newNoteItem('id-4', {}, null).notebookId).toBeNull();
  });

  it('shared text: a text note keeps it as its body, a checklist makes one item per line', () => {
    expect(newNoteItem('a', { body: 'hello\nthere' }, null).body).toBe('hello\nthere');
    const list = newNoteItem('b', { mode: 'checklist', body: 'milk\n\n eggs ' }, null);
    expect(list.noteType).toBe('checklist');
    expect(list.checklistItems).toEqual([
      { text: 'milk', checked: false }, { text: 'eggs', checked: false }, { text: '', checked: false },
    ]);
    expect(startingItems({ mode: 'checklist' })).toEqual([{ text: '', checked: false }]);
  });

  it('closed empty, it is removed, unless a reminder or an attachment hangs on it', () => {
    const empty = { title: '', body: '' };
    expect(dropOnClose(empty, false, 0)).toBe(true);
    expect(dropOnClose(empty, true, 0)).toBe(false);
    expect(dropOnClose(empty, false, 1)).toBe(false);
    expect(dropOnClose({ title: 'x', body: '' }, false, 0)).toBe(false);
  });
});

describe('a new board is written', () => {
  const start = '## To do\n\n## Doing\n\n## Done';
  it('once it has a title or any change to the board it opened with', () => {
    expect(boardWritten({ title: '', body: start }, start, false)).toBe(false);
    expect(boardWritten({ title: '  ', body: start }, start, false)).toBe(false);
    expect(boardWritten({ title: 'Plans', body: start }, start, false)).toBe(true);
    expect(boardWritten({ title: '', body: start + '\n- a card' }, start, false)).toBe(true);
  });

  it('a duplicate always: it came with its board, untitled or not, so it is made at once and never dropped', () => {
    expect(boardWritten({ title: '', body: start }, start, true)).toBe(true);
  });
});
