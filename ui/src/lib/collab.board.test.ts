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

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as Y from 'yjs';
import { addCard, newBoardState, readBoard } from './board/model';
import { BoardSession, openBoardDoc, stateToBase64 } from './board/session';

/**
 * A board collaborates through the same session as a text note: the same
 * room, the same session key, the same relay. It brings its own document
 * (loaded from the board's saved state, never seeded from text), which the
 * session keeps in step and leaves to the board when it goes.
 */

const ME = 'aaaaaaaa-0000-4000-8000-0000000000aa';
const NOTE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const SECRET = new Uint8Array(32).fill(7);

class FakeSocket {
  static OPEN = 1;
  static made: FakeSocket[] = [];
  readyState = 0;
  binaryType = 'blob';
  sent: unknown[] = [];
  onopen: (() => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) { FakeSocket.made.push(this); }
  send(data: unknown) { this.sent.push(data); }
  close() {}
  open() { this.readyState = FakeSocket.OPEN; this.onopen?.(); }
}

function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() { return m.size; },
    clear: () => m.clear(),
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    key: (i: number) => [...m.keys()][i] ?? null,
    removeItem: (k: string) => { m.delete(k); },
    setItem: (k: string, v: string) => { m.set(k, String(v)); },
  } as Storage;
}

let collab: typeof import('./collab');
let account: typeof import('./account');

beforeEach(async () => {
  FakeSocket.made = [];
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal('window', { location: { protocol: 'https:', host: 'note.pingolindev.com' } });
  vi.stubGlobal('sessionStorage', memoryStorage());
  vi.stubGlobal('localStorage', memoryStorage());
  // The server has no snapshot (204), as for a note never edited live.
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 204 })));
  vi.resetModules();
  const crypto = await import('./crypto');
  await crypto.initCrypto();
  account = await import('./account');
  collab = await import('./collab');
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});


/** The relay: every binary frame one socket sends reaches the others, as the server forwards it. */
function relay() {
  for (const from of FakeSocket.made) {
    const send = from.send.bind(from);
    from.send = (data: unknown) => {
      send(data);
      if (typeof data === 'string') return;
      for (const to of FakeSocket.made) {
        if (to !== from && to.readyState === FakeSocket.OPEN) {
          const bytes = data as Uint8Array;
          const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
          to.onmessage?.({ data: buffer } as MessageEvent);
        }
      }
    };
  }
}

const START = stateToBase64(newBoardState(['To do', 'Done']));
const titles = (s: BoardSession) => s.view().columns.map(c => c.cards.map(k => k.title));

describe('a board in a collab session', () => {
  it('is neither seeded from text nor given a text root', () => {
    account.setTabAccount(ME);
    const board = new BoardSession(openBoardDoc(START, ''));
    const s = new collab.CollabSession(NOTE, '## To do', undefined, SECRET, { doc: board.doc });
    expect(s.doc).toBe(board.doc);
    expect(board.doc.share.has('body')).toBe(false);
    expect(readBoard(board.doc).columns.map(c => c.title)).toEqual(['To do', 'Done']);
  });

  it('two devices see each other\'s cards, both ways, live', () => {
    account.setTabAccount(ME);
    const a = new BoardSession(openBoardDoc(START, ''));
    const b = new BoardSession(openBoardDoc(START, ''));
    // b added a card before it joined: the first sync brings it over.
    addCard(b.doc, b.view().columns[1].id, 'offline on b');
    const sa = new collab.CollabSession(NOTE, '', undefined, SECRET, { doc: a.doc });
    const sb = new collab.CollabSession(NOTE, '', undefined, SECRET, { doc: b.doc });
    sa.connect();
    sb.connect();
    relay();
    FakeSocket.made[0].open();
    FakeSocket.made[1].open();
    expect(titles(a)).toEqual([[], ['offline on b']]);
    let seenOnB = 0;
    b.onChange(local => { if (!local) seenOnB++; });
    addCard(a.doc, a.view().columns[0].id, 'live on a');
    expect(titles(b)).toEqual([['live on a'], ['offline on b']]);
    expect(seenOnB).toBe(1);
    sa.destroy();
    sb.destroy();
  });

  it('leaves the board\'s document to the board when it goes, and sends no more', () => {
    account.setTabAccount(ME);
    const board = new BoardSession(openBoardDoc(START, ''));
    const s = new collab.CollabSession(NOTE, '', undefined, SECRET, { doc: board.doc });
    s.connect();
    FakeSocket.made[0].open();
    s.destroy();
    const sent = FakeSocket.made[0].sent.length;
    addCard(board.doc, board.view().columns[0].id, 'after');
    expect(board.view().cardCount).toBe(1);
    expect(FakeSocket.made[0].sent.length).toBe(sent);
    // A new session (a new key) goes on with the same board.
    const again = new collab.CollabSession(NOTE, '', undefined, new Uint8Array(32).fill(8), { doc: board.doc });
    expect(again.doc.isDestroyed).toBeFalsy();
  });

  /**
   * A page that does not know boards opens a board as its text. If
   * its text session joined the board's room under the same key, the
   * board would take that text into its own state for good, shown
   * nowhere and counted against its size. So the board's session has
   * a key of its own: the two read nothing of each other.
   */
  it('a page from before boards, editing the board as text in the same room, shares nothing with it', async () => {
    account.setTabAccount(ME);
    const board = new BoardSession(openBoardDoc(START, ''));
    const older = new collab.CollabSession(NOTE, '## To do\n\n## Done', undefined, SECRET);
    const sb = new collab.CollabSession(NOTE, '', undefined, SECRET, { doc: board.doc });
    older.connect();
    sb.connect();
    relay();
    FakeSocket.made[0].open();
    FakeSocket.made[1].open();
    // The text session joins on its text: no one in the room it can read.
    await vi.advanceTimersByTimeAsync(collab.JOIN_WAIT_MS);
    older.yText.insert(0, 'typed in an older page\n');
    addCard(board.doc, board.view().columns[0].id, 'on the board');
    expect(board.doc.share.has('body')).toBe(false);
    expect(titles(board)).toEqual([['on the board'], []]);
    expect(older.getText()).toBe('typed in an older page\n## To do\n\n## Done');
    expect(older.doc.share.has('cards')).toBe(false);
    older.destroy();
    sb.destroy();
  });

  it('a text note still gets a document of its own, seeded with its text once it has joined', async () => {
    account.setTabAccount(ME);
    const s = new collab.CollabSession(NOTE, 'hello', undefined, SECRET);
    expect(s.getText()).toBe('');
    s.connect();
    FakeSocket.made[0].open();
    await vi.advanceTimersByTimeAsync(collab.JOIN_WAIT_MS);
    expect(s.getText()).toBe('hello');
    const doc = s.doc;
    s.destroy();
    expect((doc as Y.Doc & { isDestroyed?: boolean }).isDestroyed).toBe(true);
  });
});
