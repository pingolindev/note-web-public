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
import { readFileSync } from 'node:fs';
import { parseTrelloJson } from './trelloJson';
import { loadBoard, readBoard } from '../../board/model';
import { stateFromBase64 } from '../../board/session';
import type { ImportedNote } from '../types';

/**
 * A real Trello export, end to end, checked against the file's own numbers:
 * set TRELLO_EXPORT to the path of one (`npx vitest run trelloJson.export`).
 * Real exports hold people's names and words, so none is kept with the code,
 * and these checks compare counts only: they never print the file's text.
 */
const path = process.env.TRELLO_EXPORT;

type Raw = Record<string, any>;

describe.skipIf(!path)('a real Trello export', () => {
  it('comes over as its open lists and cards, in order, with what was left out counted', async () => {
    const bytes = readFileSync(path!);
    const raw = JSON.parse(bytes.toString('utf8')) as Raw;
    let note: ImportedNote | null = null;
    const notices: string[] = [];
    for await (const ev of parseTrelloJson(new Blob([bytes]))) {
      if (ev.kind === 'note') note = ev.note;
      if (ev.kind === 'notice') notices.push(ev.line);
      if (ev.kind === 'error') throw new Error('refused');
    }
    expect(note).not.toBeNull();
    const board = readBoard(loadBoard(stateFromBase64(note!.boardState)!));

    // The file's own numbers.
    const pos = (x: Raw) => (typeof x.pos === 'number' ? x.pos : Number.POSITIVE_INFINITY);
    const lists = (raw.lists as Raw[]).map((l, i) => ({ l, i })).sort((a, b) => pos(a.l) - pos(b.l) || a.i - b.i).map(x => x.l);
    const open = lists.filter(l => !l.closed);
    const openIds = new Set(open.map(l => l.id));
    const cards = raw.cards as Raw[];
    const kept = cards.filter(c => !c.closed && openIds.has(c.idList));
    const leftOut = cards.length - kept.length;
    const uploads = kept.reduce((n, c) => n + (c.attachments ?? []).filter((a: Raw) => a.isUpload).length, 0);

    expect(board.columns.map(c => c.title)).toEqual(open.map(l => String(l.name).trim()));
    const desc = String(raw.desc ?? '').trim();
    for (const [i, list] of open.entries()) {
      const want = kept.filter(c => c.idList === list.id).length + (i === 0 && desc ? 1 : 0);
      expect(board.columns[i].cards.length, `cards in column ${i + 1}`).toBe(want);
    }
    expect(board.cardCount).toBe(kept.length + (desc && open.length ? 1 : 0));
    expect(notices).toContain(`${leftOut} archived card${leftOut === 1 ? ' was' : 's were'} left out.`);
    if (uploads > 0) expect(notices).toContain(`${uploads} file${uploads === 1 ? '' : 's'} stayed in Trello, with a link on ${uploads === 1 ? 'its card' : 'their cards'}.`);
    if ((raw.actions ?? []).length >= 1000) expect(notices.some(n => /latest 1,000 actions/.test(n))).toBe(true);

    // Every link an attachment had is in its card's text, and no address that
    // is not a web one became a link.
    const texts = board.columns.flatMap(c => c.cards.map(k => k.text)).join('\n');
    for (const c of kept) for (const a of (c.attachments ?? []) as Raw[]) {
      if (/^https?:\/\//.test(a.url)) expect(texts.includes(a.url)).toBe(true);
    }
    expect(/\]\((?!https?:\/\/|<https?:\/\/)/.test(texts)).toBe(false);
    expect(texts.includes('smartCard-inline')).toBe(false);
  });
});
