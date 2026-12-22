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
import { join } from 'node:path';

/**
 * A question the app asks in two places is asked with the same keys in both,
 * so it reads the same in every language, not only in English. (The block
 * question, asked from a shared note and from an invitation, is held in
 * lib/blockedPeople.test.ts.)
 */
const read = (path: string) => readFileSync(join(__dirname, '..', '..', path), 'utf8');

describe('the same question, the same words', () => {
  it('moving one note to the Trash: from the list and from the note window', () => {
    for (const file of ['pages/NotesView.tsx', 'components/NoteModal.tsx']) {
      const source = read(file);
      expect(source, file).toContain("t('notes.moveToTrashQuestion')");
      expect(source, file).toContain("t('notes.moveToTrashDetailNamed', { title");
      expect(source, file).toContain("t('notes.moveToTrashDetail')");
      expect(source, file).toContain("confirmLabel: t('common.moveToTrash')");
    }
  });
});
