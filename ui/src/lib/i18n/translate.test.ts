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

import { afterEach, describe, expect, it } from 'vitest';
import { addDictionary, fill, hasDictionary, removeDictionaryForTests, translate } from './translate';

/** A made-up dictionary under the French and Japanese slots, put back after each test. */
const kept = { fr: hasDictionary('fr'), ja: hasDictionary('ja') };
afterEach(async () => {
  for (const lang of ['fr', 'ja'] as const) {
    removeDictionaryForTests(lang);
    if (kept[lang]) addDictionary(lang, (await import(`./locales/${lang}.json`)).default);
  }
});

describe('translate', () => {
  it('finds a nested key in English', () => {
    expect(translate('en', 'common.cancel')).toBe('Cancel');
  });

  it("falls back to English for a key a language lacks, and to the key when English lacks it too", () => {
    addDictionary('fr', { common: { cancel: 'Annuler' } });
    expect(translate('fr', 'common.cancel')).toBe('Annuler');
    expect(translate('fr', 'common.close')).toBe('Close');
    expect(translate('fr', 'common.noSuchKey')).toBe('common.noSuchKey');
    expect(translate('en', 'common')).toBe('common');
  });

  it('a language whose words have not arrived reads as English', () => {
    removeDictionaryForTests('fr');
    expect(translate('fr', 'common.cancel')).toBe('Cancel');
  });

  it('fills placeholders in one pass: a value holding "{x}" or "$&" stays as written', () => {
    expect(fill('Delete “{title}”?', { title: '{count} $& $1' })).toBe('Delete “{count} $& $1”?');
    expect(fill('{a} and {b}', { a: '{b}', b: 'B' })).toBe('{b} and B');
    expect(fill('{known} {unknown}', { known: 1 })).toBe('1 {unknown}');
    expect(fill('no params')).toBe('no params');
  });

  it("picks the plural form by each language's own rule", () => {
    addDictionary('fr', { n: { notes_one: '{count} note', notes_other: '{count} notes' } });
    addDictionary('ja', { n: { notes_one: '{count}件', notes_other: '{count}件のメモ' } });
    // French counts 0 and 1 as one; English says "0 notes".
    expect(translate('fr', 'n.notes', { count: 0 })).toBe('0 note');
    expect(translate('fr', 'n.notes', { count: 1 })).toBe('1 note');
    expect(translate('fr', 'n.notes', { count: 2 })).toBe('2 notes');
    // Japanese has one form, "other", whatever the count.
    expect(translate('ja', 'n.notes', { count: 1 })).toBe('1件のメモ');
    // A category the language does not write (French "many") reads its "other".
    expect(translate('fr', 'n.notes', { count: 1_000_000 })).toBe('1000000 notes');
  });

  it('a count with no plural forms fills the plain key', () => {
    addDictionary('fr', { n: { size: '{count} Mo' } });
    expect(translate('fr', 'n.size', { count: 3 })).toBe('3 Mo');
  });
});
