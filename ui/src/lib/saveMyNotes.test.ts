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

import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * "Save my notes" (lib/saveMyNotes.ts): what it saves, and when the waiting
 * screen offers it at all. A never-approved account usually has no notes, and
 * then there is no button and nothing more is asked of the server.
 */
const readOwnNotes = vi.fn();
const unsentOwnNotes = vi.fn();
const readAll = vi.fn();
vi.mock('../stores/notes', () => ({ notesStore: { readOwnNotes: () => readOwnNotes(), unsentOwnNotes: () => unsentOwnNotes() } }));
vi.mock('../stores/reminders', () => ({ remindersStore: { readAll: () => readAll() } }));

import { notesToSave, notesWithFiles, readOwnBackup, withUnsent } from './saveMyNotes';

const own = (notes: { id: string; hasAttachments?: boolean; title?: string }[], undecryptableNoteIds: string[] = []) => ({
  notes, undecryptableNoteIds, notebooks: [{ id: 'nb-1', name: 'School' }], labelColors: {}, editorModes: {}, notebookShares: {},
});
const reminder = { id: 'r1', itemId: 'n1', triggerAt: '2026-12-01T09:00:00Z', repeatRule: null, dismissed: false };

beforeEach(() => {
  readOwnNotes.mockReset();
  unsentOwnNotes.mockReset().mockResolvedValue([]);
  readAll.mockReset();
});

describe('"Save my notes"', () => {
  it('a never-approved account: nothing to save, no button, and its reminders are not asked for', async () => {
    readOwnNotes.mockResolvedValue(own([]));
    const source = await readOwnBackup();
    expect(source).toMatchObject({ notes: [], reminders: [] });
    expect(readAll).not.toHaveBeenCalled();
    expect(notesToSave(source)).toBe(false);
  });

  it('an account with notes: the notes, their list and the reminders, and the button shows', async () => {
    readOwnNotes.mockResolvedValue(own([{ id: 'n1' }, { id: 'n2', hasAttachments: true }]));
    readAll.mockResolvedValue([reminder]);
    const source = await readOwnBackup();
    expect(source).toMatchObject({ notebooks: [{ id: 'nb-1', name: 'School' }], reminders: [reminder] });
    expect(source?.notes.map(n => n.id)).toEqual(['n1', 'n2']);
    expect(notesToSave(source)).toBe(true);
    expect(notesWithFiles(source)).toBe(true);
    expect(notesWithFiles({ ...source!, notes: [source!.notes[0]] })).toBe(false);
  });

  it('nothing is offered from a read that failed: not a short file', async () => {
    readOwnNotes.mockResolvedValue(null);
    expect(await readOwnBackup()).toBeNull();
    expect(readAll).not.toHaveBeenCalled();

    readOwnNotes.mockResolvedValue(own([{ id: 'n1' }]));
    readAll.mockResolvedValue(null);
    const source = await readOwnBackup();
    expect(source).toBeNull();
    expect(notesToSave(source)).toBe(false);
    expect(notesToSave(undefined)).toBe(false);
  });
});

describe('"Save my notes" and what this browser could not send', () => {
  it('saves its copy over the server\'s, and a note only it has, and no longer counts that note as unreadable', async () => {
    readOwnNotes.mockResolvedValue(own([{ id: 'n1', title: 'server' }, { id: 'n2', title: 'server' }], ['n3']));
    unsentOwnNotes.mockResolvedValue([{ id: 'N1', title: 'written here' }, { id: 'n3', title: 'only here' }]);
    readAll.mockResolvedValue([]);
    const source = await readOwnBackup();
    expect(source?.notes.map(n => [n.id, n.title])).toEqual([['N1', 'written here'], ['n2', 'server'], ['n3', 'only here']]);
    expect(source?.undecryptableNoteIds).toEqual([]);
    expect(notesToSave(source)).toBe(true);
  });

  it('an account whose only notes were never sent still gets the button', async () => {
    readOwnNotes.mockResolvedValue(own([]));
    unsentOwnNotes.mockResolvedValue([{ id: 'n1', title: 'written offline' }]);
    readAll.mockResolvedValue([]);
    expect(notesToSave(await readOwnBackup())).toBe(true);
    expect(readAll).toHaveBeenCalledTimes(1);
  });

  it('withUnsent keeps the server\'s order and adds the rest after it', () => {
    const n = (id: string, title: string) => ({ id, title }) as never;
    expect(withUnsent([n('a', 's'), n('b', 's')], [n('c', 'u'), n('B', 'u')]).map((x: { id: string }) => x.id)).toEqual(['a', 'B', 'c']);
  });
});
