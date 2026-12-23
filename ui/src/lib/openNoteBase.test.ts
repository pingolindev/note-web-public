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
import { nextBaseStep, sameSnap, savesAgainstBase, type NoteSnap } from './openNoteBase';

/**
 * An open note never overwrites a newer edit it has not seen.
 *
 * Two sessions of one account: A keeps the note open, B saves a new body, A
 * syncs and types. If the server kept A's stale text plus the typing, B's edit
 * would be gone, with no conflict copy.
 */
const snap = (body: string, more: Partial<NoteSnap> = {}): NoteSnap =>
  ({ title: 'T', body, labels: [], color: null, notebookId: null, ...more });

const base = { version: 5, snap: snap('first') };

describe('nextBaseStep', () => {
  it('nothing newer in the store: nothing to do', () => {
    expect(nextBaseStep({ row: { version: 5, snap: snap('first') }, base, current: snap('first'), dirty: false, saving: false })).toBe('none');
    expect(nextBaseStep({ row: null, base, current: snap('first'), dirty: false, saving: false })).toBe('none');
  });

  it('the dev reproduction: another device\'s edit arrives while nothing is typed here, and is shown', () => {
    expect(nextBaseStep({ row: { version: 6, snap: snap('edit made on B') }, base, current: snap('first'), dirty: false, saving: false }))
      .toBe('take-theirs');
  });

  it('our own save landing (the store has what we show): the base moves up, the text stays', () => {
    expect(nextBaseStep({ row: { version: 6, snap: snap('first plus') }, base, current: snap('first plus'), dirty: false, saving: false }))
      .toBe('advance');
  });

  it('a pin, archive or attachment write moved only fields the window does not edit: the base moves up, typing is kept', () => {
    expect(nextBaseStep({ row: { version: 6, snap: snap('first') }, base, current: snap('first, typing'), dirty: true, saving: false }))
      .toBe('advance');
  });

  it('typing on an old base is left alone: its save is refused and kept as a conflict copy', () => {
    expect(nextBaseStep({ row: { version: 6, snap: snap('edit made on B') }, base, current: snap('first, typing'), dirty: true, saving: false }))
      .toBe('keep-typing');
  });

  it('a save in flight is waited for', () => {
    expect(nextBaseStep({ row: { version: 6, snap: snap('edit made on B') }, base, current: snap('first, typing'), dirty: false, saving: true }))
      .toBe('wait');
  });

  it('after that save went into a conflict copy, the newer version is shown, and we say where ours went', () => {
    expect(nextBaseStep({ row: { version: 6, snap: snap('edit made on B') }, base, current: snap('first, typing'), dirty: false, saving: false }))
      .toBe('take-theirs-ours-copied');
  });

  it('labels, colour and notebook count as content', () => {
    expect(sameSnap(snap('x', { labels: ['a'] }), snap('x', { labels: ['b'] }))).toBe(false);
    expect(sameSnap(snap('x', { color: '#fff' }), snap('x'))).toBe(false);
    expect(sameSnap(snap('x', { notebookId: 'n1' }), snap('x'))).toBe(false);
    expect(sameSnap(snap('x', { labels: ['a', 'b'] }), snap('x', { labels: ['a', 'b'] }))).toBe(true);
  });
});

describe('savesAgainstBase', () => {
  /**
   * A shared checklist is saved against its base, although someone else could
   * be in it: saved on the newest version the store has, with no check, it
   * would drop the other person's change. Only a live session merges what
   * others typed, and only text notes have one.
   */
  it('a checklist always, shared or not', () => {
    expect(savesAgainstBase({ checklist: true, liveText: false })).toBe(true);
  });

  it('a text note whose live session is not connected', () => {
    expect(savesAgainstBase({ checklist: false, liveText: false })).toBe(true);
  });

  it('not a text note whose live session is connected: the session merges the words', () => {
    expect(savesAgainstBase({ checklist: false, liveText: true })).toBe(false);
  });

  it('items do not count as content of their own: the body says what they say', () => {
    expect(sameSnap(snap('- [ ] a', { items: [{ id: '1', text: 'a', checked: false }] }),
      snap('- [ ] a', { items: [{ id: '2', text: 'a', checked: false }] }))).toBe(true);
  });
});
