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

import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it, vi } from 'vitest';
import { translate } from './i18n/translate';

/**
 * A note a copyright takedown holds is not filed into a notebook that has people (the server
 * refuses it too), and the page says why where the move is made.
 */

const held = new Set<string>();
vi.mock('../stores/takedowns', () => ({ takedownsStore: { isHeld: (id: string) => held.has(id) } }));
const standing: Record<string, string[]> = {};
const openedVia: Record<string, 'vault' | 'share'> = {};
vi.mock('../stores/notebooks', () => ({
  notebooksStore: {
    getNotebookShares: (id: string) => (standing[id] ?? []).map((email) => ({ email })),
    notebookOpenedVia: (id: string) => openedVia[id] ?? null,
  },
}));

const { takedownRefusesMove } = await import('./takedownMove');

describe('filing a note a takedown holds', () => {
  held.add('held');
  standing.shared = ['ben@example.test'];
  openedVia.theirs = 'share';
  openedVia.mine = 'vault';

  it('is refused into a notebook with people, mine or one shared with me', () => {
    expect(takedownRefusesMove('held', 'shared')).toBe(true);
    expect(takedownRefusesMove('held', 'theirs')).toBe(true);
  });

  it('is open into a notebook nobody else has, and out of any notebook', () => {
    expect(takedownRefusesMove('held', 'mine')).toBe(false);
    expect(takedownRefusesMove('held', null)).toBe(false);
  });

  it('is never refused for a note no takedown holds', () => {
    expect(takedownRefusesMove('free', 'shared')).toBe(false);
  });

  it('says why where the move is made: the note\'s notebook picker and the selection bar', () => {
    for (const file of [join('..', 'components', 'NoteModal.tsx'), join('..', 'components', 'SelectionBar.tsx')]) {
      const src = readFileSync(join(__dirname, file), 'utf8');
      expect(src).toContain('takedownRefusesMove(');
      expect(src).toContain("t('notes.takenDownMove')");
    }
    expect(translate('en', 'notes.takenDownMove')).toBe("This note can't go into a shared notebook because of a copyright notice.");
  });
});
