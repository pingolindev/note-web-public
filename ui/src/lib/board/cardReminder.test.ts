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
import { cardOfDetails, detailsFor, detailsKey, REMIND_HOUR, remindAgain, remindAt } from './cardReminder';

describe('a card\'s reminder', () => {
  it('fires on a day at the morning hour there, and at a time at that time', () => {
    const day = remindAt('2026-12-24')!;
    expect([day.getFullYear(), day.getMonth(), day.getDate(), day.getHours(), day.getMinutes()]).toEqual([2026, 11, 24, REMIND_HOUR, 0]);
    expect(remindAt('2026-12-24T15:30:00Z')!.toISOString()).toBe('2026-12-24T15:30:00.000Z');
    expect(remindAt(null)).toBeNull();
    expect(remindAt('whenever')).toBeNull();
  });

  it('is set again when the date moves, and goes when the date goes or passes', () => {
    const now = new Date(2026, 11, 20, 12);
    const was = remindAt('2026-12-24')!.toISOString();
    expect(remindAgain(was, '2026-12-24', now)).toBe('keep');
    expect(remindAgain(was, '2026-12-28', now)).toBe('move');
    expect(remindAgain(was, null, now)).toBe('drop');
    expect(remindAgain(was, '2026-12-01', now)).toBe('drop');
  });

  it('seals its details under a key of its own, and they name the card', () => {
    const content = new Uint8Array(32).fill(4);
    const key = detailsKey(content);
    expect(key).toHaveLength(32);
    expect(Buffer.from(key).equals(Buffer.from(content))).toBe(false);
    expect(Buffer.from(detailsKey(content)).equals(Buffer.from(key))).toBe(true);
    expect(cardOfDetails(detailsFor('abc123'))).toBe('abc123');
    expect(cardOfDetails('{"kind":"other","card":"x"}')).toBeNull();
    expect(cardOfDetails('not json')).toBeNull();
    expect(cardOfDetails(null)).toBeNull();
  });
});
