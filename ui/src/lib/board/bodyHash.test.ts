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
import { boardBodyHash, editedElsewhere } from './bodyHash';

describe('a board\'s text hash', () => {
  it('is the same for the same text and differs for any other', () => {
    expect(boardBodyHash('## To do\n- a')).toBe(boardBodyHash('## To do\n- a'));
    expect(boardBodyHash('## To do\n- a')).not.toBe(boardBodyHash('## To do\n- b'));
    expect(boardBodyHash('')).toMatch(/^[0-9a-f]{32}$/);
  });

  it('tells a board whose text was edited where boards are not known', () => {
    const body = '## To do\n- a';
    const board = { noteType: 'board', boardState: 'AAA', boardBodyHash: boardBodyHash(body), body };
    expect(editedElsewhere(board)).toBe(false);
    expect(editedElsewhere({ ...board, body: body + '\nadded in an older page' })).toBe(true);
    // Nothing to tell by: a board written before the hash, a board rebuilt from its text, any other note.
    expect(editedElsewhere({ ...board, boardBodyHash: undefined, body: 'x' })).toBe(false);
    expect(editedElsewhere({ ...board, boardState: undefined, body: 'x' })).toBe(false);
    expect(editedElsewhere({ ...board, noteType: 'text', body: 'x' })).toBe(false);
  });
});
