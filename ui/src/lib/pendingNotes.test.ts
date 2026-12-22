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
import {
  placeNote, shouldShowQueued, editsIn, hasEdits, foldIntoCreate, createFromCard, afterCreate, afterLanding, carriesText, wordsOf,
  EDITABLE, LANDED_AT, nextUpdate,
  type QueuedEdit,
} from './pendingNotes';
import { mergeNotes } from './noteMerge';
import type { NoteItem } from '../stores/notes';

const n = (id: string, title = '') => ({ id, title });

describe('placing a note that has just been created', () => {
  it('puts a brand-new note at the front', () => {
    expect(placeNote([n('a'), n('b')], n('c')).map(x => x.id)).toEqual(['c', 'a', 'b']);
  });

  /**
   * A note written offline is already on screen under this id; the
   * create that finally lands must take its place, not sit above it.
   */
  it('replaces the offline row instead of duplicating it', () => {
    const list = [n('a'), n('queued', 'Shopping'), n('b')];
    const landed = placeNote(list, n('queued', 'Shopping'));

    expect(landed).toHaveLength(3);
    expect(landed.filter(x => x.id === 'queued')).toHaveLength(1);
  });

  /** A note that syncs while being read must not jump to the top of the grid. */
  it('leaves the replaced note exactly where it was', () => {
    const landed = placeNote([n('a'), n('queued'), n('b')], n('queued'));
    expect(landed.map(x => x.id)).toEqual(['a', 'queued', 'b']);
  });

  it('takes the incoming version of the row, not the stale one', () => {
    const landed = placeNote([n('queued', 'old title')], n('queued', 'new title'));
    expect(landed[0].title).toBe('new title');
  });

  it('does not mutate the list it was given', () => {
    const before = [n('a'), n('queued')];
    placeNote(before, n('queued', 'changed'));
    expect(before.map(x => x.title)).toEqual(['', '']);
  });

  /** Cached rows can arrive with holes in them. */
  it('survives a hole in the list', () => {
    const list = [n('a'), undefined as unknown as { id: string }, n('b')];
    expect(() => placeNote(list, n('c'))).not.toThrow();
  });
});

describe('whether a queued create shows a row', () => {
  it('shows one for a note written just now', () => {
    expect(shouldShowQueued(false)).toBe(true);
  });

  /**
   * A phone with no signal retries the queue on every wake-up. Adding a row
   * per attempt would stack copies of one note up the grid.
   */
  it('adds nothing on a replay, however many times it fails', () => {
    expect(shouldShowQueued(true)).toBe(false);
  });
});

/**
 * An edit never replaces a waiting create: the rules. The store's own tests
 * (stores/notes.waitingCreate.test) run them against a server and a queue.
 */
type Note = {
  id: string; title: string; body: string; color: string | null; notebookId: string | null;
  isPinned: boolean; isArchived: boolean; labels: string[]; version: number; pendingSync?: boolean;
};
const note = (over: Partial<Note> = {}): Note => ({
  id: 'n1', title: 'Shopping', body: 'milk', color: null, notebookId: null,
  isPinned: false, isArchived: false, labels: [], version: 0, ...over,
});
const waiting = (over: Partial<QueuedEdit<Note>> = {}): QueuedEdit<Note> => ({
  id: 'n1', note: note(), op: 'create', queuedAt: '2026-10-07T09:00:00Z', account: 'acct', ...over,
});

describe('what counts as an edit', () => {
  it('is the fields an update sends, and nothing else of what it was handed', () => {
    const handed = { ...note({ title: 'Edited' }), wrappedContentKey: 'w', createdAt: 't', deleted: false } as Partial<Note>;
    expect(editsIn<Note>(handed)).toEqual({
      title: 'Edited', body: 'milk', color: null, notebookId: null, isPinned: false, isArchived: false, labels: [],
    });
  });

  it('keeps a field set to nothing (no colour, no notebook) and leaves out one not touched', () => {
    expect(editsIn<Note>({ color: null, notebookId: null, title: undefined })).toEqual({ color: null, notebookId: null });
    expect(editsIn<Note>({})).toEqual({});
  });

  it('never the id, the version or the waiting mark: those are the card\'s, not an edit', () => {
    for (const field of ['id', 'version', 'pendingSync', 'createdAt', 'updatedAt', 'deleted', 'wrappedContentKey']) {
      expect(EDITABLE as readonly string[]).not.toContain(field);
    }
  });

  it('every field of a note that an update can change is one', () => {
    // A board's state is one (lib/board/model): folded into a waiting create,
    // a board would otherwise land as its text alone.
    expect([...EDITABLE].sort()).toEqual([
      'boardState', 'body', 'checklistItems', 'color', 'editMode', 'hasAttachments', 'isArchived', 'isPinned', 'labels',
      'noteType', 'notebookId', 'sortOrder', 'title',
    ]);
  });

  it('is told apart from none', () => {
    expect(hasEdits({ title: 'x' })).toBe(true);
    expect(hasEdits({})).toBe(false);
    expect(hasEdits(null)).toBe(false);
    expect(hasEdits(undefined)).toBe(false);
  });
});

describe('an edit of a note whose create is still waiting', () => {
  it('stays a create, of the note as it is now, and remembers what was changed', () => {
    const folded = foldIntoCreate(waiting(), { title: 'Groceries' });
    expect(folded.op).toBe('create');
    expect(folded.note).toEqual(note({ title: 'Groceries' }));
    expect(folded.edits).toEqual({ title: 'Groceries' });
    // The rest of the entry is as it was: its id, when it was queued, whose it is.
    expect(folded).toMatchObject({ id: 'n1', queuedAt: '2026-10-07T09:00:00Z', account: 'acct' });
  });

  it('a second edit adds to the first, and the later word on a field wins', () => {
    const once = foldIntoCreate(waiting(), { title: 'Groceries', isPinned: true });
    const twice = foldIntoCreate(once, { title: 'Groceries for Sunday', labels: ['errands'] });
    expect(twice.edits).toEqual({ title: 'Groceries for Sunday', isPinned: true, labels: ['errands'] });
    expect(twice.note).toEqual(note({ title: 'Groceries for Sunday', isPinned: true, labels: ['errands'] }));
  });

  it('does not change the entry it was given', () => {
    const before = waiting();
    foldIntoCreate(before, { title: 'Groceries' });
    expect(before.note.title).toBe('Shopping');
    expect(before.edits).toBeUndefined();
  });
});

describe('the create of a card that waits with nothing in the queue', () => {
  it('is made from the card, with the change, and counts ALL of it as changed', () => {
    const made = createFromCard(note({ pendingSync: true }), { body: 'milk, eggs' }, '2026-10-07T10:00:00Z');
    expect(made).toMatchObject({ id: 'n1', op: 'create', queuedAt: '2026-10-07T10:00:00Z' });
    expect(made.note).toEqual(note({ pendingSync: true, body: 'milk, eggs' }));
    // Whether an earlier attempt landed is not known: if one did, the row there is older than this.
    expect(made.edits).toEqual({
      title: 'Shopping', body: 'milk, eggs', color: null, notebookId: null, isPinned: false, isArchived: false, labels: [],
    });
  });
});

describe('when a create has ended', () => {
  const NOW = '2026-10-07T11:00:00Z';
  const there = note({ version: 1 });

  it('an entry nobody edited simply goes', () => {
    expect(afterCreate(waiting(), there, NOW)).toBeNull();
    expect(afterCreate(waiting({ edits: {} }), there, NOW)).toBeNull();
  });

  it('one that was edited becomes the update of those edits, on the row the server has', () => {
    const next = afterCreate(waiting({ edits: { title: 'Groceries', isArchived: true } }), there, NOW);
    expect(next?.edits).toEqual({ title: 'Groceries', isArchived: true });
    expect(next?.queue).toEqual({
      id: 'n1', op: 'update', queuedAt: NOW, account: 'acct',
      note: note({ version: 1, title: 'Groceries', isArchived: true }),
    });
  });

  it('a create that did NOT reach the server leaves no update behind', () => {
    expect(afterCreate(waiting({ edits: { title: 'Groceries' } }), null, NOW)).toBeNull();
  });

  it('nothing is made of an entry that is not a create, or of none', () => {
    expect(afterCreate(waiting({ op: 'update', edits: { title: 'Groceries' } }), there, NOW)).toBeNull();
    expect(afterCreate(null, there, NOW)).toBeNull();
    expect(afterCreate(undefined, there, NOW)).toBeNull();
  });
});

describe('what is worth keeping of edits to a note that is gone', () => {
  it('words: a title, a body, a checklist', () => {
    expect(carriesText({ title: 'x' })).toBe(true);
    expect(carriesText({ body: '' })).toBe(true);
    expect(carriesText({ checklistItems: [] } as never)).toBe(true);
  });

  it('not a position, a pin, a colour, a label or a notebook', () => {
    expect(carriesText({ isPinned: true, color: 'teal', labels: ['a'], notebookId: 'nb', sortOrder: 3 } as never)).toBe(false);
    expect(carriesText({})).toBe(false);
    expect(carriesText(null)).toBe(false);
    expect(carriesText(undefined)).toBe(false);
  });
});

describe('what a create that found its note on the server may still send', () => {
  type N = { id: string; title: string; body: string; checklistItems?: { text: string; checked: boolean }[]; isPinned?: boolean; notebookId?: string | null };
  const row: N = { id: 'a', title: 'Shopping', body: 'milk' };
  const folded = (edits: Partial<N>, over: Partial<QueuedEdit<N>> = {}): QueuedEdit<N> => ({
    id: 'a', op: 'create', queuedAt: 't', note: { ...row, ...edits }, edits, ...over,
  });

  it('a new note is at version 1', () => {
    expect(LANDED_AT).toBe(1);
  });

  it('nothing, when the create carries no changes', () => {
    expect(afterLanding(null, row, 1)).toBe('nothing');
    expect(afterLanding({ note: row, edits: {} }, row, 1)).toBe('nothing');
    expect(afterLanding({ note: row }, row, 3)).toBe('nothing');
  });

  it('a row still as it landed takes the changes, whatever they are', () => {
    expect(afterLanding(folded({ body: 'milk, eggs' }), row, LANDED_AT)).toBe('send');
    expect(afterLanding(folded({ isPinned: true }), row, LANDED_AT)).toBe('send');
    // Also a card made into a create again: the row is what that card first sent.
    expect(afterLanding(folded({ body: 'milk, eggs' }, { remade: true }), row, LANDED_AT)).toBe('send');
  });

  it('a row changed since: words written here are kept as a note of their own, never sent over it', () => {
    const changed: N = { ...row, body: 'milk, bread' };
    expect(afterLanding(folded({ body: 'milk, eggs' }), changed, 2)).toBe('keep-as-copy');
    expect(afterLanding(folded({ title: 'Groceries' }), changed, 2)).toBe('keep-as-copy');
    expect(afterLanding(folded({ checklistItems: [{ text: 'eggs', checked: false }] }), changed, 5)).toBe('keep-as-copy');
    // With a pin beside the words, too: the words decide.
    expect(afterLanding(folded({ body: 'milk, eggs', isPinned: true }), changed, 2)).toBe('keep-as-copy');
  });

  it('a row changed since: a pin, a colour or a move holds no words and is sent', () => {
    const changed: N = { ...row, body: 'milk, bread' };
    expect(afterLanding(folded({ isPinned: true }), changed, 2)).toBe('send');
    expect(afterLanding(folded({ notebookId: 'nb' }), changed, 2)).toBe('send');
  });

  it('a row changed since, and the words written here are the words it has: sent, nothing is replaced', () => {
    const changed: N = { ...row, body: 'milk, eggs' };
    expect(afterLanding(folded({ body: 'milk, eggs', isPinned: true }), changed, 2)).toBe('send');
  });

  it('a card made into a create again, on a row changed since: nothing of it is sent', () => {
    const changed: N = { ...row, body: 'milk, bread', isPinned: true };
    // Other words than the row: kept, as a note of their own.
    expect(afterLanding(folded({ title: 'Shopping', body: 'milk' }, { remade: true }), changed, 3)).toBe('keep-as-copy');
    // The row's words: an old card of the same note. Its pin, colour and notebook are not sent either.
    expect(afterLanding(folded({ title: 'Shopping', body: 'milk, bread', isPinned: false, notebookId: 'old' }, { remade: true }), changed, 3)).toBe('nothing');
  });

  it('a card made into a create again says so, and a change folded into it keeps saying so', () => {
    const remade = createFromCard<N>(row, {}, 't');
    expect(remade.remade).toBe(true);
    expect(foldIntoCreate(remade, { body: 'milk, eggs' }).remade).toBe(true);
    // An ordinary waiting create does not.
    expect(foldIntoCreate<N>({ id: 'a', op: 'create', queuedAt: 't', note: row }, { body: 'x' }).remade).toBeUndefined();
  });

  it('the words of a note are its title, its text and its list, and nothing else', () => {
    expect(wordsOf({ title: 'a', body: 'b' })).toBe(wordsOf({ title: 'a', body: 'b', checklistItems: undefined }));
    expect(wordsOf({ title: 'a', body: 'b' })).toBe(wordsOf({ title: 'a', body: 'b', checklistItems: [] }));
    expect(wordsOf({})).toBe(wordsOf({ title: '', body: '' }));
    expect(wordsOf(null)).toBe(wordsOf({}));
    expect(wordsOf({ title: 'a', body: 'b' })).not.toBe(wordsOf({ title: 'a', body: 'c' }));
    expect(wordsOf({ title: 'a', body: 'b' })).not.toBe(wordsOf({ title: 'A', body: 'b' }));
    expect(wordsOf({ title: 'a', checklistItems: [{ text: 'x', checked: false }] })).not.toBe(wordsOf({ title: 'a', checklistItems: [{ text: 'x', checked: true }] }));
    // A pin or a colour is not words.
    expect(wordsOf({ title: 'a', body: 'b', isPinned: true, color: 'teal' } as never)).toBe(wordsOf({ title: 'a', body: 'b' }));
  });
});

describe('nextUpdate: an update waiting, and the next edit of the same note', () => {
  type C = Partial<NoteItem> & { title: string; body: string };
  const card = (body: string, over: Partial<NoteItem> = {}): C => ({ title: 'T', body, noteType: 'text', labels: [], isPinned: false, ...over });
  const merge = (b: C, l: C, s: C) => mergeNotes(b, l, s) as Partial<C> | null;

  it('nothing waiting: the edit, on its own version', () => {
    const out = nextUpdate<C>(null, { note: card('x'), baseVersion: 4, base: card('') }, merge);
    expect(out).toEqual({ note: card('x'), baseVersion: 4, base: card(''), copy: null });
  });

  it('made on the same version (offline, one after another): the first one\'s base stays', () => {
    const base = card('a');
    const out = nextUpdate<C>(
      { note: card('A'), baseVersion: 3, base },
      { note: card('A', { isPinned: true }), baseVersion: 3, base: card('A') /* the card, not the server's note */, onWaitingCard: true },
      merge,
    );
    expect(out).toMatchObject({ note: { body: 'A', isPinned: true }, baseVersion: 3, base, copy: null });
  });

  it('same version, on the waiting card, undoing the waiting change: undone', () => {
    const base = card('a', { notebookId: 'nb' });
    const out = nextUpdate<C>(
      { note: card('a', { notebookId: null }), baseVersion: 3, base },
      { note: card('a', { notebookId: 'nb' }), baseVersion: 3, base: card('a', { notebookId: null }), onWaitingCard: true },
      merge,
    );
    expect(out.note.notebookId).toBe('nb');
  });

  it('same version, on a card a full pull put back: the waiting change is kept too', () => {
    const base = card('a\nb');
    const out = nextUpdate<C>(
      { note: card('A\nb'), baseVersion: 3, base },
      { note: card('a\nb', { isPinned: true }), baseVersion: 3, base },
      merge,
    );
    expect(out.note).toMatchObject({ body: 'A\nb', isPinned: true });
  });

  it('made on a newer version: the waiting change put together with it, then this one', () => {
    const out = nextUpdate<C>(
      { note: card('A\nb\nc', { isPinned: true }), baseVersion: 3, base: card('a\nb\nc') },
      { note: card('a\nb\nC', { labels: ['weekly'] }), baseVersion: 4, base: card('a\nb\nC') },
      merge,
    );
    expect(out).toMatchObject({ baseVersion: 4, base: { body: 'a\nb\nC' }, copy: null });
    expect(out.note).toMatchObject({ body: 'A\nb\nC', isPinned: true, labels: ['weekly'] });
  });

  it('the waiting change clashes with the newer version: kept as a copy, and the edit goes on its own', () => {
    const waiting = card('a\nmine\nc');
    const out = nextUpdate<C>(
      { note: waiting, baseVersion: 3, base: card('a\nb\nc') },
      { note: card('a\ntheirs\nc', { isPinned: true }), baseVersion: 4, base: card('a\ntheirs\nc') },
      merge,
    );
    expect(out.copy).toBe(waiting);
    expect(out).toMatchObject({ baseVersion: 4, note: { body: 'a\ntheirs\nc', isPinned: true } });
  });

  it('a waiting entry with no base (an older page\'s): a copy only when its words are nowhere else', () => {
    const older = { note: card('mine'), baseVersion: 3, base: null };
    expect(nextUpdate<C>(older, { note: card('theirs'), baseVersion: 4, base: card('theirs') }, merge).copy).toEqual(card('mine'));
    expect(nextUpdate<C>(older, { note: card('mine'), baseVersion: 4, base: card('theirs') }, merge).copy).toBeNull();
    expect(nextUpdate<C>(older, { note: card('x'), baseVersion: 4, base: card('mine') }, merge).copy).toBeNull();
  });

  it('a waiting change of no words (a pin) is not copied when it cannot be put together', () => {
    const out = nextUpdate<C>(
      { note: card('a', { isPinned: true }), baseVersion: 3, base: card('a') },
      { note: card('b'), baseVersion: 4, base: null },
      merge,
    );
    expect(out.copy).toBeNull();
  });
});
