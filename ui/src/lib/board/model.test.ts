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
import {
  addCard, addColumn, addItem, BOARD_MAX_BYTES, boardFromSpec, boardMarkdown, cardMap, deleteCard, deleteColumn,
  duplicateState, encodeState, loadBoard, mergeStates, moveCard, moveColumn, newBoardState,
  parseMarkdown, placeOf, readBoard, rebuildFromMarkdown, setAssignee, setDue, setItemDone,
  setLabel, setText, stateSize, yText,
} from './model';

/** Two devices with the same board, as after an open: each its own client id. */
function pair(state = newBoardState(['To do', 'Doing', 'Done'])) {
  return [loadBoard(state), loadBoard(state)] as const;
}

/** Bring two documents level, as the relay or a save-and-merge does. */
function sync(a: Y.Doc, b: Y.Doc) {
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a, Y.encodeStateVector(b)));
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b, Y.encodeStateVector(a)));
}

const titles = (doc: Y.Doc) => readBoard(doc).columns.map(c => [c.title, c.cards.map(k => k.title)]);
const colId = (doc: Y.Doc, title: string) => readBoard(doc).columns.find(c => c.title === title)!.id;
const cardId = (doc: Y.Doc, title: string) => readBoard(doc).columns.flatMap(c => c.cards).find(c => c.title === title)!.id;

describe('a new board', () => {
  it('has its columns in order and no cards', () => {
    const doc = loadBoard(newBoardState(['To do', 'Doing', 'Done']));
    expect(titles(doc)).toEqual([['To do', []], ['Doing', []], ['Done', []]]);
    expect(readBoard(doc).cardCount).toBe(0);
  });

  it('edits under its own client id, never the one that built the seed', () => {
    const state = newBoardState(['A']);
    const seeded = new Y.Doc();
    Y.applyUpdate(seeded, state);
    const [a, b] = pair(state);
    expect(a.clientID).not.toBe(b.clientID);
    expect([...a.store.clients.keys()]).not.toContain(a.clientID);
  });
});

describe('cards and columns', () => {
  it('adds, moves and deletes', () => {
    const doc = loadBoard(newBoardState(['To do', 'Doing', 'Done']));
    const todo = colId(doc, 'To do');
    addCard(doc, todo, 'one');
    addCard(doc, todo, 'two');
    addCard(doc, todo, 'zero', 0);
    expect(titles(doc)[0]).toEqual(['To do', ['zero', 'one', 'two']]);

    moveCard(doc, cardId(doc, 'two'), colId(doc, 'Doing'), 0);
    moveCard(doc, cardId(doc, 'zero'), todo, 5);
    expect(titles(doc)).toEqual([['To do', ['one', 'zero']], ['Doing', ['two']], ['Done', []]]);
    expect(placeOf(doc, cardId(doc, 'zero'))).toEqual({ column: todo, index: 1 });

    deleteCard(doc, cardId(doc, 'one'));
    moveColumn(doc, colId(doc, 'Done'), 0);
    expect(titles(doc)).toEqual([['Done', []], ['To do', ['zero']], ['Doing', ['two']]]);

    deleteColumn(doc, colId(doc, 'To do'));
    expect(titles(doc)).toEqual([['Done', []], ['Doing', ['two']]]);
    expect(readBoard(doc).cardCount).toBe(1);

    const added = addColumn(doc, 'Later');
    expect(readBoard(doc).columns.at(-1)!.id).toBe(added);
  });

  it('moving a card or a column to where it is writes nothing', () => {
    const doc = loadBoard(newBoardState(['A', 'B']));
    const a = colId(doc, 'A');
    addCard(doc, a, 'first');
    const id = addCard(doc, a, 'middle');
    addCard(doc, a, 'last');
    let updates = 0;
    doc.on('update', () => updates++);
    moveCard(doc, id, a, 1);
    moveColumn(doc, colId(doc, 'B'), 1);
    moveColumn(doc, colId(doc, 'B'), 9);
    expect(updates).toBe(0);
    moveCard(doc, id, a, 2);
    expect(updates).toBe(1);
  });

  it('a column title is one line', () => {
    const doc = loadBoard(newBoardState(['A\nB']));
    expect(titles(doc)[0][0]).toBe('A B');
  });
});

describe('two devices at once', () => {
  it('two moves of ONE card leave it in one place, the same on both', () => {
    const [a, b] = pair();
    const id = addCard(a, colId(a, 'To do'), 'card');
    sync(a, b);
    moveCard(a, id, colId(a, 'Doing'), 0);
    moveCard(b, id, colId(b, 'Done'), 0);
    sync(a, b);
    expect(readBoard(a).cardCount).toBe(1);
    expect(titles(a)).toEqual(titles(b));
    const shown = readBoard(a).columns.flatMap(c => c.cards).filter(c => c.id === id);
    expect(shown).toHaveLength(1);
    // Column and position come from the same move.
    const at = cardMap(a, id)!.get('at') as { column: string; pos: string };
    expect([colId(a, 'Doing'), colId(a, 'Done')]).toContain(at.column);
  });

  it('cards moved by two people into the same gap are all there, once, in the same order', () => {
    const [a, b] = pair();
    const todo = colId(a, 'To do');
    for (const t of ['p', 'q', 'r', 's']) addCard(a, todo, t);
    sync(a, b);
    // Both put a different card between p and q.
    moveCard(a, cardId(a, 'r'), todo, 1);
    moveCard(b, cardId(b, 's'), todo, 1);
    sync(a, b);
    const order = titles(a)[0][1] as string[];
    expect([...order].sort()).toEqual(['p', 'q', 'r', 's']);
    expect(order[0]).toBe('p');
    expect(order[3]).toBe('q');
    expect(titles(b)).toEqual(titles(a));
  });

  it('a card dropped between two that share a key lands between them (the column is spread again)', () => {
    const [a, b] = pair();
    const todo = colId(a, 'To do');
    addCard(a, todo, 'first');
    addCard(a, todo, 'last');
    addCard(a, todo, 'mover');
    sync(a, b);
    // Both fill the gap after "first" at once: "mover" and "x" get the same key.
    moveCard(a, cardId(a, 'mover'), todo, 1);
    addCard(b, todo, 'x', 1);
    sync(a, b);
    const cards = () => readBoard(a).columns[0].cards;
    const tied = cards().filter(c => c.title === 'mover' || c.title === 'x');
    expect(tied[0].pos).toBe(tied[1].pos);
    expect(cards().map(c => c.title).slice(1, 3).sort()).toEqual(['mover', 'x']);
    // Put "last" between the two.
    moveCard(a, cardId(a, 'last'), todo, 2);
    sync(a, b);
    expect(cards().map(c => c.title)).toEqual(['first', tied[0].title, 'last', tied[1].title]);
    expect(titles(b)).toEqual(titles(a));
    const keys = cards().map(c => c.pos);
    expect(new Set(keys).size).toBe(4);
    expect([...keys].sort()).toEqual(keys);
  });

  it('cards added by both are all kept', () => {
    const [a, b] = pair();
    addCard(a, colId(a, 'To do'), 'from a');
    addCard(b, colId(b, 'To do'), 'from b');
    sync(a, b);
    expect((titles(a)[0][1] as string[]).sort()).toEqual(['from a', 'from b']);
  });

  it('a delete wins over a move made at the same time, and nothing is left behind', () => {
    const [a, b] = pair();
    const id = addCard(a, colId(a, 'To do'), 'card');
    sync(a, b);
    deleteCard(a, id);
    moveCard(b, id, colId(b, 'Done'), 0);
    sync(a, b);
    expect(readBoard(a).cardCount).toBe(0);
    expect(readBoard(b).cardCount).toBe(0);
  });

  it('a card moved into a column deleted at the same time shows in the first column', () => {
    const [a, b] = pair();
    const id = addCard(a, colId(a, 'To do'), 'card');
    sync(a, b);
    const doing = colId(a, 'Doing');
    deleteColumn(a, doing);
    moveCard(b, id, doing, 0);
    sync(a, b);
    expect(titles(a)).toEqual([['To do', ['card']], ['Done', []]]);
    expect(titles(b)).toEqual(titles(a));
  });

  it('two people typing in one card keep both their words', () => {
    const [a, b] = pair();
    const id = addCard(a, colId(a, 'To do'), 'Paint');
    sync(a, b);
    a.transact(() => yText(cardMap(a, id), 'title')!.insert(5, ' the fence'));
    b.transact(() => yText(cardMap(b, id), 'title')!.insert(0, 'Buy and '));
    sync(a, b);
    expect(readBoard(a).columns[0].cards[0].title).toBe('Buy and Paint the fence');
    expect(readBoard(b).columns[0].cards[0].title).toBe('Buy and Paint the fence');
  });

  it('a checklist item, a label and a date added on two devices at once are all kept', () => {
    const [a, b] = pair();
    const id = addCard(a, colId(a, 'To do'), 'Trip');
    sync(a, b);
    addItem(a, id, 'tickets');
    addItem(b, id, 'passport');
    setLabel(a, id, 'travel', true);
    setLabel(b, id, 'family', true);
    setDue(b, id, '2026-12-24');
    sync(a, b);
    const card = readBoard(a).columns[0].cards[0];
    expect(card.items.map(i => i.text).sort()).toEqual(['passport', 'tickets']);
    expect(card.labels).toEqual(['family', 'travel']);
    expect(card.due).toBe('2026-12-24');
    expect(readBoard(b).columns[0].cards[0]).toEqual(card);
  });

  it('offline edits on both, merged as a save does, keep everything', () => {
    const state = newBoardState(['To do', 'Done']);
    const [a, b] = pair(state);
    addCard(a, colId(a, 'To do'), 'written offline on a');
    addCard(b, colId(b, 'Done'), 'written offline on b');
    const merged = loadBoard(mergeStates([encodeState(a), encodeState(b), state]));
    expect(titles(merged)).toEqual([['To do', ['written offline on a']], ['Done', ['written offline on b']]]);
    // Merging again, in any order, changes nothing.
    const again = mergeStates([encodeState(merged), encodeState(b), encodeState(a)]);
    expect(titles(loadBoard(again))).toEqual(titles(merged));
  });
});

describe('the text a board is written as', () => {
  const md = [
    '- loose card',
    '',
    '## To do',
    '- Buy paint',
    '  Two litres, white.',
    '',
    '  Not the cheap one.',
    '  - [ ] Brushes',
    '  - [x] Tape',
    '- Call Sam',
    '',
    '## Doing',
    '',
    '## Done',
    '- Fence',
  ].join('\n');

  it('reads back as the same board', () => {
    const doc = loadBoard(rebuildFromMarkdown(md));
    // A card written before the first heading is the first column's first.
    expect(boardMarkdown(readBoard(doc))).toBe(md.replace('- loose card\n\n', '').replace('## To do\n', '## To do\n- loose card\n'));
    const card = readBoard(doc).columns[0].cards.find(c => c.title === 'Buy paint')!;
    expect(card.text).toBe('Two litres, white.\n\nNot the cheap one.');
    expect(card.items.map(i => [i.text, i.done])).toEqual([['Brushes', false], ['Tape', true]]);
  });

  it('round-trips what boardMarkdown writes', () => {
    const doc = loadBoard(newBoardState(['To do', 'Done']));
    const id = addCard(doc, colId(doc, 'To do'), 'Paint');
    doc.transact(() => yText(cardMap(doc, id), 'text')!.insert(0, 'line one\n\n  indented\nlast'));
    addItem(doc, id, 'brush');
    addCard(doc, colId(doc, 'Done'), '');
    const text = boardMarkdown(readBoard(doc));
    const back = loadBoard(rebuildFromMarkdown(text));
    expect(boardMarkdown(readBoard(back))).toBe(text);
    expect(readBoard(back).columns[0].cards[0].text).toBe('line one\n\n  indented\nlast');
  });

  it('keeps every word of any other text', () => {
    const spec = parseMarkdown('Shopping\nmilk\n\n# Week\n* eggs\nplain line');
    expect(spec.columns).toEqual([{ title: 'Week', cards: [
      { title: 'Shopping', text: '', items: [] },
      { title: 'milk', text: '', items: [] },
      { title: 'eggs', text: '', items: [] },
      { title: 'plain line', text: '', items: [] },
    ] }]);
    // With no heading at all, one column with no name holds them.
    expect(parseMarkdown('a\nb').columns).toEqual([{ title: '', cards: [
      { title: 'a', text: '', items: [] }, { title: 'b', text: '', items: [] },
    ] }]);
  });

  it('is rebuilt the same on every device, so two rebuilds merge to one board', () => {
    expect(rebuildFromMarkdown(md)).toEqual(rebuildFromMarkdown(md));
    const a = loadBoard(rebuildFromMarkdown(md));
    const b = loadBoard(rebuildFromMarkdown(md));
    addCard(a, colId(a, 'Doing'), 'new on a');
    addCard(b, colId(b, 'Done'), 'new on b');
    sync(a, b);
    expect(readBoard(a).cardCount).toBe(6);
    expect(titles(a)).toEqual(titles(b));
    expect(rebuildFromMarkdown(`${md} `)).not.toEqual(rebuildFromMarkdown(md));
  });

  it('an empty text is an empty board', () => {
    const doc = loadBoard(rebuildFromMarkdown(''));
    expect(readBoard(doc)).toEqual({ columns: [], loose: [], cardCount: 0 });
    expect(parseMarkdown('')).toEqual({ columns: [] });
    expect(boardMarkdown(readBoard(doc))).toBe('');
  });
});

describe('duplicate', () => {
  it('copies columns, cards, checklists, labels and dates under new ids, with nobody assigned', () => {
    const doc = loadBoard(newBoardState(['To do', 'Done']));
    const id = addCard(doc, colId(doc, 'To do'), 'Template card');
    addItem(doc, id, 'step');
    setItemDone(doc, id, readBoard(doc).columns[0].cards[0].items[0].id, true);
    setLabel(doc, id, 'weekly', true);
    setDue(doc, id, '2026-12-31');
    setAssignee(doc, id, '9b0e7a3c-0000-4000-8000-000000000001', true);
    const copy = loadBoard(duplicateState(doc));
    const was = readBoard(doc);
    const now = readBoard(copy);
    expect(titles(copy)).toEqual(titles(doc));
    expect(now.columns[0].cards[0]).toMatchObject({
      title: 'Template card', labels: ['weekly'], due: '2026-12-31', assignees: [],
      items: [expect.objectContaining({ text: 'step', done: true })],
    });
    const ids = (v: typeof was) => [...v.columns.map(c => c.id), ...v.columns.flatMap(c => c.cards.map(k => k.id))];
    expect(ids(now).filter(x => ids(was).includes(x))).toEqual([]);
  });
});

describe('a board made from a spec', () => {
  it('holds the spec\'s columns, cards, checklists, labels and dates, in order, under new ids', () => {
    const spec = {
      columns: [
        { title: 'To do', cards: [{ title: 'Paint', text: 'Two litres.', items: [{ text: 'Tape', done: true }, { text: 'Brush', done: false }], labels: ['home'], due: '2031-01-02' }, { title: 'Sand' }] },
        { title: 'Done', cards: [] },
      ],
    };
    const a = readBoard(loadBoard(boardFromSpec(spec)));
    expect(a.columns.map(c => [c.title, c.cards.map(k => k.title)])).toEqual([['To do', ['Paint', 'Sand']], ['Done', []]]);
    expect(a.columns[0].cards[0]).toMatchObject({
      text: 'Two litres.', labels: ['home'], due: '2031-01-02', assignees: [], reminder: null,
      items: [expect.objectContaining({ text: 'Tape', done: true }), expect.objectContaining({ text: 'Brush', done: false })],
    });
    const b = readBoard(loadBoard(boardFromSpec(spec)));
    expect(b.columns[0].id).not.toBe(a.columns[0].id);
  });

  it('merges and edits as any board: two devices that take it in, then each add a card, hold both', () => {
    const [a, b] = pair(boardFromSpec({ columns: [{ title: 'To do', cards: [{ title: 'One' }] }] }));
    addCard(a, colId(a, 'To do'), 'From a');
    addCard(b, colId(b, 'To do'), 'From b');
    sync(a, b);
    expect(readBoard(a).columns[0].cards.map(c => c.title).sort()).toEqual(['From a', 'From b', 'One']);
    expect(titles(a)).toEqual(titles(b));
  });
});

describe('size', () => {
  it('a full board stays well under the relay frame, and deleting cards frees room', () => {
    const doc = loadBoard(newBoardState(['To do']));
    const todo = colId(doc, 'To do');
    const words = 'x'.repeat(9_000);
    let added = 0;
    while (stateSize(doc) < BOARD_MAX_BYTES) {
      const id = addCard(doc, todo, `card ${added++}`);
      doc.transact(() => yText(cardMap(doc, id), 'text')!.insert(0, words));
    }
    const full = stateSize(doc);
    expect(full).toBeLessThan(BOARD_MAX_BYTES + 20_000);
    // The whole board in one sync frame, sealed: still far from 2 MiB.
    expect(full + 64).toBeLessThan(2 * 1024 * 1024 * 0.6);
    for (const card of readBoard(doc).columns[0].cards.slice(0, added / 2)) deleteCard(doc, card.id);
    expect(stateSize(doc)).toBeLessThan(full * 0.6);
  });
});

describe('setText', () => {
  it('changes only what differs', () => {
    const doc = new Y.Doc();
    const text = doc.getText('t');
    text.insert(0, 'hello world');
    const deltas: unknown[] = [];
    text.observe(e => deltas.push(e.delta));
    setText(text, 'hello brave world');
    setText(text, 'hello brave world!');
    setText(text, 'hi brave world!');
    expect(text.toString()).toBe('hi brave world!');
    expect(deltas).toEqual([
      [{ retain: 6 }, { insert: 'brave ' }],
      [{ retain: 17 }, { insert: '!' }],
      [{ retain: 1 }, { delete: 4 }, { insert: 'i' }],
    ]);
  });
});
