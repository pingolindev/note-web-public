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

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildTrelloBoard,
  cleanTrelloText,
  pieces,
  readTrelloExport,
  splitTitle,
  TRELLO_FILE_MAX_BYTES,
  trelloBoardSpec,
  type TrelloBoard,
  type TrelloWords,
} from './trello';
import { parseTrelloJson } from './parsers/trelloJson';
import {
  boardFromSpec,
  boardMarkdown,
  CARD_TEXT_MAX,
  CARD_TITLE_MAX,
  ITEM_TEXT_MAX,
  loadBoard,
  readBoard,
  rebuildFromMarkdown,
  type BoardView,
} from '../board/model';
import { stateFromBase64 } from '../board/session';
import type { ImportProgress, ImportedNote } from './types';

/**
 * A Trello board export as a board (lib/importers/trello), over a made-up
 * export of the shape Trello writes: lists, cards, labels, checklists,
 * actions (comments among them) and custom fields.
 */

type Raw = Record<string, unknown>;

/** The words a page in English writes, with dates as plain ISO days, so the tests read them. */
const words: TrelloWords = {
  comments: 'Comments',
  commentBy: (name, date) => `${name}, ${date}:`,
  someone: 'Someone',
  dueDone: (date) => `Done, due ${date}`,
  continued: (title) => `${title} (continued)`,
  aboutBoard: 'About this board',
  field: (name, value) => `${name}: ${value}`,
  labelInFull: (name) => `Label: ${name}`,
  colour: (color) => ({ green: 'Green', sky: 'Sky', red_dark: 'Dark Red' } as Record<string, string>)[color] ?? color,
  day: (at) => new Date(at).toISOString().slice(0, 10),
  moment: (at) => new Date(at).toISOString().slice(0, 16).replace('T', ' '),
};

const list = (id: string, name: string, pos: number, closed = false): Raw => ({ id, name, pos, closed, idBoard: 'b1' });
const card = (id: string, idList: string, name: string, pos: number, more: Raw = {}): Raw =>
  ({ id, idList, name, pos, closed: false, desc: '', idLabels: [], idChecklists: [], attachments: [], customFieldItems: [], due: null, dueComplete: false, ...more });
const comment = (cardId: string, text: string, date: string, fullName?: string): Raw =>
  ({ type: 'commentCard', date, data: { card: { id: cardId }, text }, memberCreator: fullName ? { fullName, username: 'u' } : {} });

/** A made-up export: a board with two open lists, one archived, and their cards. */
function exportOf(more: Raw = {}): Raw {
  return {
    id: 'b1',
    name: 'Launch plan',
    desc: '',
    closed: false,
    url: 'https://trello.com/b/xxxx/launch-plan',
    lists: [list('l2', 'Doing', 32768.5), list('l1', 'To do', 16384), list('l3', 'Old', 100, true)],
    cards: [
      card('c2', 'l1', 'Second', 2000),
      card('c1', 'l1', 'First', 1000),
      card('c3', 'l2', 'Building', 50),
      card('c4', 'l3', 'In an archived list', 1),
      card('c5', 'l1', 'Archived card', 1500, { closed: true }),
    ],
    labels: [],
    checklists: [],
    actions: [],
    customFields: [],
    ...more,
  };
}

function boardOf(raw: Raw): TrelloBoard {
  const read = readTrelloExport(raw);
  if (!read.ok) throw new Error(read.reason);
  return read.board;
}

function built(raw: Raw, max?: number): { view: BoardView; leftOut: ReturnType<typeof trelloBoardSpec>['leftOut'] } {
  const out = buildTrelloBoard(boardOf(raw), words, max);
  if (!out.ok) throw new Error('too big');
  return { view: readBoard(loadBoard(out.state)), leftOut: out.leftOut };
}

const cardNamed = (view: BoardView, title: string) => view.columns.flatMap(c => c.cards).find(c => c.title === title)!;

async function parse(text: string | Blob): Promise<ImportProgress[]> {
  const blob = typeof text === 'string' ? new Blob([text]) : text;
  const events: ImportProgress[] = [];
  for await (const ev of parseTrelloJson(blob)) events.push(ev);
  return events;
}

afterEach(() => vi.unstubAllGlobals());

describe('lists and cards', () => {
  it('become columns and cards, in Trello\'s order by position', () => {
    const { view } = built(exportOf());
    expect(view.columns.map(c => c.title)).toEqual(['To do', 'Doing']);
    expect(view.columns[0].cards.map(c => c.title)).toEqual(['First', 'Second']);
    expect(view.columns[1].cards.map(c => c.title)).toEqual(['Building']);
  });

  it('keep the file\'s order where positions are the same or missing', () => {
    const { view } = built(exportOf({
      lists: [list('l1', 'A', 5), list('l2', 'B', 5)],
      cards: [card('x', 'l1', 'x', 7), card('y', 'l1', 'y', 7), { ...card('z', 'l1', 'z', 0), pos: 'top' }],
    }));
    expect(view.columns.map(c => c.title)).toEqual(['A', 'B']);
    expect(view.columns[0].cards.map(c => c.title)).toEqual(['x', 'y', 'z']);
  });

  it('leave out archived lists with their cards, and archived cards, and count them', () => {
    const { view, leftOut } = built(exportOf());
    expect(view.cardCount).toBe(3);
    expect(leftOut.archived).toBe(2);
  });

  it('put the board\'s own description in a card at the top', () => {
    const { view } = built(exportOf({ desc: 'What this board is for.' }));
    expect(view.columns[0].cards[0]).toMatchObject({ title: 'About this board', text: 'What this board is for.' });
  });
});

describe('a card keeps', () => {
  it('its description, labels and due date', () => {
    const { view } = built(exportOf({
      labels: [
        { id: 'g', name: '', color: 'green' },
        { id: 'n', name: 'Urgent', color: 'red' },
        { id: 'd', name: '', color: 'red_dark' },
        { id: 'none', name: '', color: null },
      ],
      cards: [card('c1', 'l1', 'First', 1, {
        desc: 'Two litres, white.', idLabels: ['g', 'n', 'd', 'none', 'missing'], due: '2031-05-07T16:00:00.000Z',
      })],
    }));
    const c = cardNamed(view, 'First');
    expect(c.text).toBe('Two litres, white.');
    // An unnamed label is called by its colour, in the language shown; one with neither is none.
    expect(c.labels).toEqual(['Dark Red', 'Green', 'Urgent']);
    expect(c.due).toBe('2031-05-07T16:00:00.000Z');
  });

  it('a label the board no longer lists, by the card\'s own copy of it', () => {
    const { view } = built(exportOf({ cards: [card('c1', 'l1', 'First', 1, { idLabels: ['x'], labels: [{ id: 'x', name: 'Kept', color: 'sky' }] })] }));
    expect(cardNamed(view, 'First').labels).toEqual(['Kept']);
  });

  it('a due date marked complete as a line of text, never a date that shows as overdue', () => {
    const { view } = built(exportOf({ cards: [card('c1', 'l1', 'First', 1, { due: '2020-01-02T09:00:00.000Z', dueComplete: true })] }));
    const c = cardNamed(view, 'First');
    expect(c.due).toBeNull();
    expect(c.text).toBe('Done, due 2020-01-02');
  });

  it('its checklists as its one list, ticks kept, each item named after its checklist when there are several', () => {
    const one = built(exportOf({
      cards: [card('c1', 'l1', 'First', 1)],
      checklists: [{ id: 'k1', idCard: 'c1', name: 'Checklist', pos: 1, checkItems: [
        { name: 'Tape', state: 'complete', pos: 2 }, { name: 'Brushes', state: 'incomplete', pos: 1 },
      ] }],
    }));
    expect(cardNamed(one.view, 'First').items.map(i => [i.text, i.done])).toEqual([['Brushes', false], ['Tape', true]]);

    const two = built(exportOf({
      cards: [card('c1', 'l1', 'First', 1)],
      checklists: [
        { id: 'k2', idCard: 'c1', name: 'Build', pos: 2, checkItems: [{ name: 'Code', state: 'incomplete', pos: 1 }] },
        { id: 'k1', idCard: 'c1', name: 'Design', pos: 1, checkItems: [{ name: 'Sketch', state: 'complete', pos: 1 }, { name: 'Review', state: 'incomplete', pos: 2 }] },
      ],
    }));
    expect(cardNamed(two.view, 'First').items.map(i => [i.text, i.done])).toEqual([
      ['Design: Sketch', true], ['Design: Review', false], ['Build: Code', false],
    ]);
  });

  it('its links as links, and its uploaded files as their name and Trello link, counted', () => {
    const { view, leftOut } = built(exportOf({
      cards: [card('c1', 'l1', 'First', 1, { attachments: [
        { name: 'Spec', url: 'https://example.com/spec', isUpload: false, pos: 1 },
        { name: 'photo.png', url: 'https://trello.com/1/cards/c1/attachments/a2/download/photo.png', isUpload: true, pos: 2 },
        { name: 'https://example.com/plain', url: 'https://example.com/plain', isUpload: false, pos: 3 },
        { name: '[draft] notes.pdf', url: 'https://trello.com/1/cards/c1/attachments/a4/download/n.pdf', isUpload: true, pos: 4 },
        { name: 'Run me', url: 'javascript:alert(1)', isUpload: false, pos: 5 },
        { name: 'Paren', url: 'https://example.com/a_(b)', isUpload: false, pos: 6 },
      ] })],
    }));
    expect(cardNamed(view, 'First').text.split('\n')).toEqual([
      '[Spec](https://example.com/spec)',
      '[photo.png](https://trello.com/1/cards/c1/attachments/a2/download/photo.png)',
      'https://example.com/plain',
      '[draft] notes.pdf: https://trello.com/1/cards/c1/attachments/a4/download/n.pdf',
      'Run me: `javascript:alert(1)`',
      '[Paren](<https://example.com/a_(b)>)',
    ]);
    expect(leftOut.files).toBe(2);
  });

  it('its comments as text, oldest first, with name and date', () => {
    const { view } = built(exportOf({
      cards: [card('c1', 'l1', 'First', 1, { desc: 'Body.' })],
      actions: [
        comment('c1', 'Shipped.', '2024-03-13T09:00:00.000Z', 'Ben Ortiz'),
        comment('c1', 'Looks good.', '2024-03-12T14:05:00.000Z', 'Ana Silva'),
        comment('c1', 'No name here.', '2024-03-14T10:00:00.000Z'),
        { type: 'updateCard', date: '2024-03-15T00:00:00.000Z', data: { card: { id: 'c1' }, text: 'not a comment' } },
      ],
    }));
    expect(cardNamed(view, 'First').text).toBe([
      'Body.', '', 'Comments', '',
      'Ana Silva, 2024-03-12 14:05:', 'Looks good.', '',
      'Ben Ortiz, 2024-03-13 09:00:', 'Shipped.', '',
      'Someone, 2024-03-14 10:00:', 'No name here.',
    ].join('\n'));
  });

  it('its custom field values as lines', () => {
    const { view } = built(exportOf({
      customFields: [
        { id: 'f1', name: 'Owner', type: 'text' },
        { id: 'f2', name: 'Points', type: 'number' },
        { id: 'f3', name: 'Ship date', type: 'date' },
        { id: 'f4', name: 'Approved', type: 'checkbox' },
        { id: 'f5', name: 'Stage', type: 'list', options: [{ id: 'o1', value: { text: 'Beta' } }] },
        { id: 'f6', name: 'Blocked', type: 'checkbox' },
      ],
      cards: [card('c1', 'l1', 'First', 1, { customFieldItems: [
        { idCustomField: 'f1', value: { text: 'Kim' } },
        { idCustomField: 'f2', value: { number: '8' } },
        { idCustomField: 'f3', value: { date: '2024-06-01T12:00:00.000Z' } },
        { idCustomField: 'f4', value: { checked: 'true' } },
        { idCustomField: 'f5', idValue: 'o1' },
        { idCustomField: 'f6', value: { checked: 'false' } },
        { idCustomField: 'gone', value: { text: 'x' } },
      ] })],
    }));
    expect(cardNamed(view, 'First').text.split('\n')).toEqual([
      'Owner: Kim', 'Points: 8', 'Ship date: 2024-06-01', 'Approved: ✓', 'Stage: Beta',
    ]);
  });
});

describe('Trello\'s text', () => {
  it('loses its link titles and stray zero-width characters', () => {
    expect(cleanTrelloText('See [https://x.org/a](https://x.org/a "smartCard-inline") now​.')).toBe('See https://x.org/a now.');
    expect(cleanTrelloText('[Docs](https://x.org/d "smartCard-inline")')).toBe('[Docs](https://x.org/d)');
    expect(cleanTrelloText('a⁠b﻿c')).toBe('abc');
    // A joiner inside an emoji stays: it is part of the emoji.
    expect(cleanTrelloText('👩‍💻')).toBe('👩‍💻');
  });

  it('makes links only of web addresses, and an image a link to it', () => {
    expect(cleanTrelloText('![shot](https://trello.com/1/cards/x/attachments/y/download/s.png)')).toBe('[shot](https://trello.com/1/cards/x/attachments/y/download/s.png)');
    expect(cleanTrelloText('[click](javascript:alert(1))')).toBe('click `javascript:alert(1)`');
    expect(cleanTrelloText('[home](file:///etc/passwd)')).toBe('home `file:///etc/passwd`');
    expect(cleanTrelloText('mail <mailto:a@b.example> or <https://x.org>')).toBe('mail `mailto:a@b.example` or <https://x.org>');
  });

  it('is cleaned in titles, items, comments and descriptions alike', () => {
    const { view } = built(exportOf({
      cards: [card('c1', 'l1', 'Fir​st', 1, { desc: 'd​' })],
      checklists: [{ id: 'k', idCard: 'c1', name: 'L', pos: 1, checkItems: [{ name: 'see [x](https://x.org "smartCard-inline")', state: 'incomplete', pos: 1 }] }],
    }));
    const c = cardNamed(view, 'First');
    expect(c.text).toBe('d');
    expect(c.items[0].text).toBe('see [x](https://x.org)');
  });
});

describe('nothing is cut', () => {
  it('a text longer than a card holds goes on in further cards right below', () => {
    const para = (n: number) => `Paragraph ${n} ${'x'.repeat(990)}`;
    const desc = Array.from({ length: 25 }, (_, i) => para(i)).join('\n');
    const { view } = built(exportOf({ cards: [card('c1', 'l1', 'Long', 1, { desc }), card('c2', 'l1', 'After', 2)] }));
    const titles = view.columns[0].cards.map(c => c.title);
    expect(titles).toEqual(['Long', 'Long (continued)', 'Long (continued)', 'After']);
    const texts = view.columns[0].cards.slice(0, 3).map(c => c.text);
    expect(texts.every(t => t.length <= CARD_TEXT_MAX)).toBe(true);
    // Split where a line ends: nothing of the text is lost but those line ends.
    expect(texts.join('\n')).toBe(desc);
  });

  it('an item longer than an item holds goes on in further items right below, ticked alike', () => {
    const long = `${'word '.repeat(150)}end`;
    const { view } = built(exportOf({
      cards: [card('c1', 'l1', 'First', 1)],
      checklists: [{ id: 'k', idCard: 'c1', name: 'L', pos: 1, checkItems: [
        { name: long, state: 'complete', pos: 1 }, { name: 'next', state: 'incomplete', pos: 2 },
      ] }],
    }));
    const items = cardNamed(view, 'First').items;
    expect(items.length).toBe(3);
    expect(items.every(i => i.text.length <= ITEM_TEXT_MAX)).toBe(true);
    expect(items.map(i => i.done)).toEqual([true, true, false]);
    expect(items[1].text.startsWith('…')).toBe(true);
    expect(`${items[0].text} ${items[1].text.slice(1)}`).toBe(long.trim());
  });

  it('a title longer than a card\'s goes on in its text', () => {
    const title = `${'Title '.repeat(100)}end`;
    const { view } = built(exportOf({ cards: [card('c1', 'l1', title, 1, { desc: 'Body.' })] }));
    const c = view.columns[0].cards[0];
    expect(c.title.length).toBeLessThanOrEqual(CARD_TITLE_MAX);
    expect(c.title.endsWith('…')).toBe(true);
    expect(c.text.startsWith('…')).toBe(true);
    expect(`${c.title.slice(0, -1)} ${c.text.split('\n\n')[0].slice(1)}`).toBe(title);
  });

  it('pieces and titles split on line breaks or spaces, never inside an emoji', () => {
    expect(pieces('aaaa\nbbbb', 6)).toEqual(['aaaa', 'bbbb']);
    expect(pieces('one two three', 9, '…')).toEqual(['one two', '…three']);
    const emoji = '😀'.repeat(5);
    for (const p of pieces(emoji, 3)) expect(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/.test(p)).toBe(false);
    expect(pieces(emoji, 3).join('')).toBe(emoji);
    expect(splitTitle('abc def', 5)).toEqual({ head: 'abc…', rest: 'def' });
  });
});

describe('a board too big', () => {
  const chatty = () => exportOf({
    cards: [card('c1', 'l1', 'First', 1)],
    actions: Array.from({ length: 40 }, (_, i) => comment('c1', `comment ${i} ${'y'.repeat(200)}`, `2024-01-${String(1 + (i % 28)).padStart(2, '0')}T00:00:00.000Z`, 'Ana')),
  });

  it('is built again without its comments, and says so', () => {
    const board = boardOf(chatty());
    const size = (withComments: boolean) => boardFromSpec(trelloBoardSpec(board, words, withComments).spec).byteLength;
    const max = Math.floor((size(true) + size(false)) / 2);
    expect(size(true)).toBeGreaterThan(max);
    const out = buildTrelloBoard(board, words, max);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.leftOut.comments).toBe(true);
    expect(out.state.byteLength).toBeLessThanOrEqual(max);
    expect(cardNamed(readBoard(loadBoard(out.state)), 'First').text).toBe('');
    // With room for them, the comments stay.
    const roomy = buildTrelloBoard(board, words);
    expect(roomy.ok && roomy.leftOut.comments).toBe(false);
  });

  it('still too big without them: refused, and nothing made', async () => {
    const out = buildTrelloBoard(boardOf(chatty()), words, 200);
    expect(out).toEqual({ ok: false, reason: 'tooBig', hadComments: true });
    const plain = buildTrelloBoard(boardOf(exportOf()), words, 200);
    expect(plain).toEqual({ ok: false, reason: 'tooBig', hadComments: false });
  });
});

describe('the file is untrusted', () => {
  it('not JSON, or not a Trello board: one sentence each, and no note', async () => {
    for (const [text, said] of [
      ['{not json', "Couldn't read that file. Pick the .json file Trello exported."],
      ['{"items": []}', "That file isn't a Trello board."],
      ['[]', "That file isn't a Trello board."],
      ['null', "That file isn't a Trello board."],
      ['42', "That file isn't a Trello board."],
      ['{"name": "x", "lists": "a", "cards": []}', "That file isn't a Trello board."],
      ['{"name": "x", "lists": []}', "That file isn't a Trello board."],
    ] as const) {
      const events = await parse(text);
      expect(events.filter(e => e.kind === 'note')).toEqual([]);
      expect(events.filter(e => e.kind === 'error').map(e => (e as { message: string }).message)).toEqual([said]);
    }
  });

  it('a cards array of 50,000, or a file larger than any board: refused in one sentence', async () => {
    const huge = JSON.stringify({ name: 'x', lists: [], cards: Array.from({ length: 50_000 }, () => ({})) });
    const events = await parse(huge);
    expect(events.map(e => e.kind)).toEqual(['error']);
    expect((events[0] as { message: string }).message).toBe('This board is too big for Note.');
    const big = { size: TRELLO_FILE_MAX_BYTES + 1, text: async () => { throw new Error('not read'); } } as unknown as Blob;
    expect((await parse(big)).map(e => e.kind)).toEqual(['error']);
  });

  it('odd types inside are read as absent, and the rest comes over', async () => {
    const raw = {
      name: 'Odd', lists: [list('l1', 'A', 1), 'x', null, { id: 7 }, { id: 'l2', name: 42, pos: 'a' }],
      cards: [
        card('c1', 'l1', 'Fine', 1),
        { id: 'c2', idList: 'l1', name: 42, pos: {}, idLabels: 'g', attachments: {}, customFieldItems: 'x', due: 7, desc: ['x'] },
        'not a card', null, { idList: 'l1' },
      ],
      labels: 'none', checklists: [{ idCard: 'c1', checkItems: null }, 'x'], actions: {}, customFields: null,
    };
    const events = await parse(JSON.stringify(raw));
    const note = events.find(e => e.kind === 'note') as { note: ImportedNote } | undefined;
    expect(note).toBeDefined();
    const view = readBoard(loadBoard(stateFromBase64(note!.note.boardState)!));
    expect(view.columns.map(c => c.title)).toEqual(['A', '']);
    expect(view.columns[0].cards.map(c => c.title)).toEqual(['Fine', '', '']);
  });
});

describe('what an import is', () => {
  it('reads nothing but the file: no request, no image', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const raw = exportOf({
      cards: [card('c1', 'l1', 'First', 1, {
        desc: '![s](https://trello.com/1/cards/c1/attachments/a/download/s.png)',
        attachments: [{ name: 'p.png', url: 'https://trello.com/1/cards/c1/attachments/a/download/p.png', isUpload: true, pos: 1, previews: [{ url: 'https://trello.com/p.png' }] }],
        cover: { idAttachment: 'a' },
      })],
    });
    const events = await parse(JSON.stringify(raw));
    expect(fetch).not.toHaveBeenCalled();
    const note = (events.find(e => e.kind === 'note') as { note: ImportedNote }).note;
    expect(note.body.includes('![')).toBe(false);
  });

  it('one board note, built as every board is, with no reminders', async () => {
    const events = await parse(JSON.stringify(exportOf({
      cards: [card('c1', 'l1', 'First', 1, { due: '2031-01-01T10:00:00.000Z', desc: 'Body.' })],
    })));
    const notes = events.filter((e): e is Extract<ImportProgress, { kind: 'note' }> => e.kind === 'note').map(e => e.note);
    expect(notes).toHaveLength(1);
    const note = notes[0];
    expect(note).toMatchObject({ title: 'Launch plan', noteType: 'board', checklistItems: null, labels: [], isArchived: false });
    const doc = loadBoard(stateFromBase64(note.boardState)!);
    const view = readBoard(doc);
    // Its text is what every board's is, so search and older apps read it as one.
    expect(note.body).toBe(boardMarkdown(view));
    const fromText = readBoard(loadBoard(rebuildFromMarkdown(note.body)));
    expect(fromText.columns.map(c => [c.title, c.cards.map(k => k.title)])).toEqual(view.columns.map(c => [c.title, c.cards.map(k => k.title)]));
    // A due date, and no reminder: the free plan's are not spent, and nothing rings.
    expect(view.columns[0].cards[0]).toMatchObject({ due: '2031-01-01T10:00:00.000Z', reminder: null });
  });

  it('says what was left out, a line each', async () => {
    const events = await parse(JSON.stringify(exportOf({
      cards: [
        card('c1', 'l1', 'First', 1, { attachments: [{ name: 'a.pdf', url: 'https://trello.com/1/cards/c1/attachments/a/download/a.pdf', isUpload: true, pos: 1 }] }),
        card('c9', 'l3', 'Archived list', 1),
      ],
      actions: Array.from({ length: 1000 }, (_, i) => ({ type: 'updateCard', date: '2024-01-01T00:00:00.000Z', data: { n: i } })),
    })));
    expect(events.filter(e => e.kind === 'notice').map(e => (e as { line: string }).line)).toEqual([
      '1 archived card was left out.',
      '1 file stayed in Trello, with a link on its card.',
      "Trello's file holds only its latest 1,000 actions, so older comments may be missing.",
    ]);
  });
});
