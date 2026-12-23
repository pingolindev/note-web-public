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
import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * Where the page meets a note deleted for good on another device, pinned in its source (these
 * tests run without a DOM; stores/notes.purged.test.ts drives the store itself). A write the
 * server refuses for an own note asks the server at once, the note window's lock does the same,
 * and an open window of a note that is gone closes, says so, and saves nothing more.
 */

const SRC = join(__dirname, '..');
const code = (path: string) => readFileSync(join(SRC, path), 'utf8');

describe('a note deleted for good on another device', () => {
  it('is asked about at once when a write to an own note is refused', () => {
    expect(code('stores/notes.ts')).toContain('if (result.status === 403) notesStore.askWhetherGone(id);');
  });

  it('is asked about when the note window cannot take its lock', () => {
    expect(code('components/NoteModal.tsx')).toContain(
      'if (r.status !== 401 && lockHardFails === 0) notesStore.askWhetherGone(noteId);',
    );
  });

  it('closes its window, which saves and stashes nothing more', () => {
    const modal = code('components/NoteModal.tsx');
    const gone = modal.slice(modal.indexOf('createEffect(on(notesStore.goneNotes'));
    const effect = gone.slice(0, gone.indexOf('}, { defer: true }));'));
    for (const step of ['dropped = true;', 'setDirty(false);', 'stopDraftTimer();', 'void removeDraft(noteId);']) {
      expect(effect).toContain(step);
    }

    const view = code('pages/NotesView.tsx');
    const closes = view.slice(view.indexOf('createEffect(on(notesStore.goneNotes'));
    const close = closes.slice(0, closes.indexOf('}, { defer: true }));'));
    expect(close).toContain('remindersStore.forgetNote(id)');
    expect(close).toContain('handleCloseModal();');
    expect(close).toContain('setNoteWentAway(true);');
    expect(view).toContain('<Show when={deepLinkMissing() || noteWentAway()}>');
    expect(view).toContain("{t('notes.unavailable')}");
  });
});
