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
