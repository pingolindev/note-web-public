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
import * as Y from 'yjs';
import { addCard, cardMap, encodeState, newBoardState, readBoard, readPeople, setCardReminder, setPeople, yText } from './model';
import { BoardSession, openBoardDoc, stateFromBase64, stateToBase64 } from './session';

const fresh = () => new BoardSession(openBoardDoc(stateToBase64(newBoardState(['To do', 'Done'])), ''));

describe('BoardSession', () => {
  it('opens from the saved state, or from the text when there is none that reads', () => {
    const saved = fresh();
    expect(saved.view().columns.map(c => c.title)).toEqual(['To do', 'Done']);
    const fromText = new BoardSession(openBoardDoc('not base64!', '## A\n- one'));
    expect(fromText.view().columns.map(c => [c.title, c.cards.map(k => k.title)])).toEqual([['A', ['one']]]);
    expect(new BoardSession(openBoardDoc(undefined, '')).view().columns).toEqual([]);
  });

  it('round-trips its state through base64', () => {
    const bytes = new Uint8Array(70_000).map((_, i) => (i * 37) & 0xff);
    expect(stateFromBase64(stateToBase64(bytes))).toEqual(bytes);
    expect(stateFromBase64('')).toBeNull();
  });

  it('tells its listeners about every change, and whether this window made it', () => {
    const s = fresh();
    const seen: boolean[] = [];
    s.onChange(local => seen.push(local));
    const id = addCard(s.doc, s.view().columns[0].id, 'mine');
    const other = new Y.Doc();
    Y.applyUpdate(other, encodeState(s.doc));
    other.transact(() => yText(cardMap(other, id), 'title')!.insert(4, ' and theirs'));
    s.take(stateToBase64(encodeState(other)));
    s.undo.undo();
    expect(seen).toEqual([true, false, true]);
    expect(s.markdown()).toBe('## To do\n\n## Done');
  });

  /**
   * What this device writes into the board by itself (auto: the note's
   * people, a card's reminder) must not be told as someone else's
   * change, which the note window saves only 5 s later and not at all
   * once it closes. It is this window's change, saved as typing is.
   */
  it('counts what this device writes by itself as this window\'s change, though it is never undone', () => {
    const s = fresh();
    const seen: boolean[] = [];
    s.onChange(local => seen.push(local));
    const id = addCard(s.doc, s.view().columns[0].id, 'card');
    s.undo.stopCapturing();
    setPeople(s.doc, { ownerName: 'Olive', shares: [] });
    setCardReminder(s.doc, id, 'r1');
    expect(seen).toEqual([true, true, true]);
    s.undo.undo();
    expect(s.view().columns[0].cards).toEqual([]);
    expect(readPeople(s.doc).get('owner')?.name).toBe('Olive');
  });

  it('takes a state in by merging, never by replacing', () => {
    const s = fresh();
    const other = new Y.Doc();
    Y.applyUpdate(other, encodeState(s.doc));
    addCard(other, readBoard(other).columns[1].id, 'from elsewhere');
    addCard(s.doc, s.view().columns[0].id, 'from here');
    s.take(stateToBase64(encodeState(other)));
    s.take(stateToBase64(encodeState(other)));
    expect(s.view().columns.map(c => c.cards.map(k => k.title))).toEqual([['from here'], ['from elsewhere']]);
  });

  it('undoes this window\'s changes only', () => {
    const s = fresh();
    addCard(s.doc, s.view().columns[0].id, 'mine');
    s.undo.stopCapturing();
    const other = new Y.Doc();
    Y.applyUpdate(other, encodeState(s.doc));
    addCard(other, readBoard(other).columns[1].id, 'theirs');
    s.take(stateToBase64(encodeState(other)));
    s.undo.undo();
    expect(s.view().columns.map(c => c.cards.map(k => k.title))).toEqual([[], ['theirs']]);
    s.undo.redo();
    expect(s.view().cardCount).toBe(2);
  });

  it('says it is full when its state reaches the cap', () => {
    const s = new BoardSession(openBoardDoc(stateToBase64(newBoardState(['A'])), ''), 4_000);
    expect(s.full()).toBe(false);
    const col = s.view().columns[0].id;
    while (!s.full()) addCard(s.doc, col, 'x'.repeat(100));
    expect(encodeState(s.doc).byteLength).toBeGreaterThanOrEqual(4_000);
  });
});
