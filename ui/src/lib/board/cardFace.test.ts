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
import { dueDay, dueMoment, dueState, formatDue, initialsOf, labelHue, listOfNames, progress } from './cardFace';

const now = new Date(2026, 11, 20, 15, 30);

describe('due dates', () => {
  it('a day alone is that day here; a time is that time', () => {
    expect(dueMoment('2026-12-24')!.getDate()).toBe(24);
    expect(dueMoment('2026-12-24T09:00:00Z')!.toISOString()).toBe('2026-12-24T09:00:00.000Z');
    expect(dueMoment('soon')).toBeNull();
    expect(dueDay('2026-12-24')).toBe('2026-12-24');
    expect(dueDay(null)).toBe('');
  });

  it('is overdue after its day, soon on it and the next, unless the card is done', () => {
    expect(dueState('2026-12-19', now)).toBe('overdue');
    expect(dueState('2026-12-19', now, true)).toBe('later');
    expect(dueState('2026-12-20', now)).toBe('soon');
    expect(dueState('2026-12-21', now)).toBe('soon');
    expect(dueState('2026-12-22', now)).toBe('later');
  });

  it('is written short, with the year only when it is another', () => {
    expect(formatDue('2026-12-24', 'en-US', now)).toBe('Dec 24');
    expect(formatDue('2027-01-02', 'en-US', now)).toBe('Jan 2, 2027');
    expect(formatDue('2026-12-24', 'fr', now)).toBe('24 déc.');
  });
});

describe("the people a card is given to", () => {
  it("are one list in the page's language, not English commas", () => {
    expect(listOfNames(['Ann'], 'en')).toBe('Ann');
    expect(listOfNames(['Ann', 'Bo', 'Cy'], 'en')).toBe('Ann, Bo, and Cy');
    expect(listOfNames(['Ann', 'Bo', 'Cy'], 'de')).toBe('Ann, Bo und Cy');
    expect(listOfNames(['Ann', 'Bo', 'Cy'], 'fr-CA')).toBe('Ann, Bo et Cy');
    expect(listOfNames(['张三', '李四', '王五'], 'zh-Hans')).toBe('张三、李四和王五');
    expect(listOfNames(['佐藤', '鈴木'], 'ja')).toBe('佐藤、鈴木');
  });

  it('fall back to the browser\'s language for a tag it refuses, and to commas without Intl.ListFormat', () => {
    expect(listOfNames(['Ann', 'Bo'], 'not a tag')).toBe(new Intl.ListFormat(undefined, { type: 'conjunction' }).format(['Ann', 'Bo']));
    const intl = Intl as { ListFormat?: typeof Intl.ListFormat };
    const kept = intl.ListFormat;
    try {
      delete intl.ListFormat;
      expect(listOfNames(['张三', '李四'], 'zh-Hans')).toBe('张三, 李四');
    } finally {
      intl.ListFormat = kept;
    }
  });
});

describe('the rest of a card face', () => {
  it('counts a checklist', () => {
    expect(progress([{ done: true }, { done: false }, { done: true }])).toEqual({ done: 2, total: 3 });
  });

  it('gives a label the same colour everywhere, whatever its case', () => {
    expect(labelHue('Urgent')).toBe(labelHue('urgent'));
    expect(labelHue('urgent')).not.toBe(labelHue('later'));
    expect(labelHue('x')).toBeGreaterThanOrEqual(0);
  });

  it('makes initials from a name or an address', () => {
    expect(initialsOf('Sam Lee')).toBe('SL');
    expect(initialsOf('ana.maria.silva@example.test')).toBe('AS');
    expect(initialsOf('kim@example.test')).toBe('K');
    expect(initialsOf('élodie')).toBe('É');
  });
});
