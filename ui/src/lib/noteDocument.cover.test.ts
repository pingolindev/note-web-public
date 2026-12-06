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
import { noteDocument } from './noteDocument';
import type { NoteItem } from '../stores/notes';
import type { NoteCover } from './noteCover';

/** The cover inside the note's document (lib/noteCover.ts, noteDocument). */

const cover: NoteCover = {
  attachment_id: '11111111-1111-4111-8111-111111111111', mime: 'image/jpeg', data: 'AAAA', w: 320, h: 200,
};
const note = (over: Partial<NoteItem> = {}): NoteItem => ({
  id: 'n1', title: 't', body: 'b', noteType: 'text', color: null, isPinned: false, isArchived: false,
  labels: [], hasAttachments: false, notebookId: null, ...over,
} as NoteItem);

describe('the cover in a saved note', () => {
  it('a note without one writes no cover key at all', () => {
    expect('cover' in noteDocument(note())).toBe(false);
  });
  it('is written when set, and kept by a save that does not touch it', () => {
    expect(noteDocument(note(), { cover }).cover).toEqual(cover);
    expect(noteDocument(note({ cover }), { title: 'new' }).cover).toEqual(cover);
  });
  it('null clears it', () => {
    expect('cover' in noteDocument(note({ cover }), { cover: null })).toBe(false);
  });
  it('this client’s cover wins over a stale one carried as another client’s field', () => {
    const stale = { ...cover, data: 'BBBB' };
    expect(noteDocument(note({ cover, extras: { cover: stale } })).cover).toEqual(cover);
  });
});
