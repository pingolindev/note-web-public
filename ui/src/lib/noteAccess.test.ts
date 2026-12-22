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
import { readOnlyNote } from './noteAccess';

/**
 * A note shared to read only opens read only. The server refuses
 * every change such a reader sends, so a window that offered them
 * would leave the reader's words at "Saving…" until it closed.
 */
describe('readOnlyNote', () => {
  it('a note shared with us to read only', () => {
    expect(readOnlyNote('share', { permission: 'view' })).toBe(true);
  });

  it('a note shared with us to edit', () => {
    expect(readOnlyNote('share', { permission: 'edit' })).toBe(false);
  });

  it('our own note, whatever the inbox holds', () => {
    expect(readOnlyNote('vault', undefined)).toBe(false);
    expect(readOnlyNote('vault', { permission: 'view' })).toBe(false);
  });

  it('a note whose key could not be told, shared to read only: read only', () => {
    expect(readOnlyNote(null, { permission: 'view' })).toBe(true);
    expect(readOnlyNote(null, undefined)).toBe(false);
  });
});
