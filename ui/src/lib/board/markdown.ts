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

/**
 * A board as text, and text as a board: what a board's `body` holds (lib/board/model).
 * No Yjs here, so the grid's cards can read a board's columns from its text
 * without loading the board code.
 */

export interface CardSpec {
  title: string;
  text?: string;
  items?: { text: string; done: boolean }[];
  labels?: string[];
  due?: string | null;
  /** Attachment ids of the note's own files (a duplicate of a board in another note drops them). */
  attachments?: string[];
}

export interface BoardSpec {
  columns: { title: string; cards: CardSpec[] }[];
  loose?: CardSpec[];
}

/** What boardMarkdown needs of a board: a structural subset of BoardView. */
export interface MarkdownView {
  columns: { title: string; cards: MarkdownCard[] }[];
  loose: MarkdownCard[];
}
export interface MarkdownCard { title: string; text: string; items: { text: string; done: boolean }[] }

export function oneLine(s: string): string {
  return s.replace(/[\r\n]+/g, ' ');
}

export function clip(s: string, max: number): string {
  return s.length > max ? s.slice(0, max) : s;
}

/**
 * The board as text: what `body` holds. A column is a heading, a card an
 * item under it, a card's text its indented lines and its checklist the
 * indented boxes after them:
 *
 *     ## To do
 *     - Buy paint
 *       Two litres, white.
 *       - [ ] Brushes
 *       - [x] Tape
 *
 *     ## Done
 */
export function boardMarkdown(view: MarkdownView): string {
  const out: string[] = [];
  const card = (c: MarkdownCard) => {
    out.push(`- ${oneLine(c.title)}`.trimEnd());
    if (c.text) for (const line of c.text.replace(/\r\n?/g, '\n').split('\n')) out.push(line ? `  ${line}` : '');
    for (const item of c.items) out.push(`  - [${item.done ? 'x' : ' '}] ${oneLine(item.text)}`.trimEnd());
  };
  view.loose.forEach(card);
  view.columns.forEach((col, i) => {
    if (out.length > 0 || i > 0) out.push('');
    out.push(`## ${oneLine(col.title)}`.trimEnd());
    col.cards.forEach(card);
  });
  return out.join('\n').replace(/^\n+/, '');
}

/** `body` read back as a board: the inverse of boardMarkdown, and forgiving of any other text. */
export function parseMarkdown(body: string): BoardSpec {
  const columns: { title: string; cards: CardSpec[] }[] = [];
  let card: (CardSpec & { lines: string[]; blanks: number }) | null = null;
  /** Cards written before the first heading: the first column's, at its top. */
  const loose: CardSpec[] = [];
  const finish = () => {
    if (!card) return;
    card.text = card.lines.join('\n');
    const { lines: _l, blanks: _b, ...done } = card;
    (columns.length ? columns[columns.length - 1].cards : loose).push(done);
    card = null;
  };
  for (const raw of (body ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.replace(/\s+$/, '');
    const heading = /^#{1,6}(?:\s+(.*))?$/.exec(line);
    if (heading) {
      finish();
      columns.push({ title: (heading[1] ?? '').trim(), cards: [] });
      continue;
    }
    const top = /^[-*+](?:\s+(.*))?$/.exec(line);
    if (top) {
      finish();
      card = { title: top[1] ?? '', text: '', items: [], lines: [], blanks: 0 };
      continue;
    }
    if (!line) {
      if (card) card.blanks++;
      continue;
    }
    const indented = /^(?: {2}|\t)(.*)$/.exec(raw);
    if (indented && card) {
      const inner = indented[1].replace(/\s+$/, '');
      const box = /^[-*+] \[([ xX])\](?:\s(.*))?$/.exec(inner);
      if (box) card.items!.push({ text: box[2] ?? '', done: box[1] !== ' ' });
      else {
        for (; card.blanks > 0; card.blanks--) card.lines.push('');
        card.lines.push(inner);
      }
      card.blanks = 0;
      continue;
    }
    // Any other text (an older app typed it into the board's text): a card of
    // its own, so no words are lost.
    finish();
    card = { title: line.trim(), text: '', items: [], lines: [], blanks: 0 };
  }
  finish();
  if (loose.length > 0) {
    if (columns.length > 0) columns[0].cards.unshift(...loose);
    else columns.push({ title: '', cards: loose });
  }
  return { columns };
}

