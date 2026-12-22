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
import en from './locales/en.json';
import { PLURAL_SUFFIX, type Tree, leaves, scanApp } from './sources.testlib';

/**
 * Every `t('key')` in the app has its English, and every English string has
 * a caller.
 *
 * `t` returns the key for a key it cannot find (translate.ts), so a missing
 * key is not a blank: it ships "notes.somethingMissing" to the screen.
 * Track's web app has the same test
 * (track ui lib/i18n/translationKeys.test.ts).
 *
 * Keys are literals, always. A key built at run time (`t(`labels.${x}`)`)
 * cannot be checked here, so it fails: choose among literal calls instead
 * (`{ hybrid: () => t('editor.modeHybrid'), … }[mode]()`).
 */

/**
 * Keys read outside src/: public/sw.js keeps its own copy of these
 * (serviceWorkerWords.test.ts), and vite-licenses.ts writes the licences
 * pages from these at build time (viteLicenses.test.ts).
 */
const READ_ELSEWHERE = new Set<string>([
  'serviceWorker.reminderTitle', 'serviceWorker.reminderBody', 'serviceWorker.cardTitle', 'serviceWorker.cardBody',
  'licenses.title', 'licenses.intro', 'licenses.components', 'licenses.texts',
]);

const english = new Map(leaves(en as Tree));
const { keys, findings } = scanApp();

function hasPlural(key: string): boolean {
  return english.has(`${key}_one`) && english.has(`${key}_other`);
}

describe('translation keys', () => {
  it('the scan reads the calls (a floor, so a broken reader cannot pass on nothing)', () => {
    expect(keys.length).toBeGreaterThan(0);
  });

  it('every t() key used in the app is in en.json', () => {
    const missing = keys
      .filter((k) => !english.has(k.key) && !(k.counted && hasPlural(k.key)))
      .map((k) => `${k.key}  (${k.file}:${k.line})`);
    expect(missing, 'a missing key renders as the dotted key itself').toEqual([]);
  });

  it('every key is a literal', () => {
    const dynamic = findings.filter((f) => f.kind === 'dynamic-key').map((f) => `${f.file}:${f.line}  ${f.text}`);
    expect(dynamic).toEqual([]);
  });

  it('no t() runs when a module loads: its words would stay in the first language', () => {
    const early = findings.filter((f) => f.kind === 'top-level-t').map((f) => `${f.file}:${f.line}  ${f.text}`);
    expect(early).toEqual([]);
  });

  it('every English string has a caller', () => {
    const used = new Set(keys.map((k) => k.key));
    const unused = [...english.keys()].filter((key) => {
      if (used.has(key) || READ_ELSEWHERE.has(key)) return false;
      const base = key.replace(PLURAL_SUFFIX, '');
      return !(base !== key && keys.some((k) => k.key === base && k.counted));
    });
    expect(unused, 'remove these from every locale, or use them').toEqual([]);
  });

  it('a plural key has its one and other forms, and is called with a count', () => {
    const bases = new Set([...english.keys()].filter((k) => PLURAL_SUFFIX.test(k)).map((k) => k.replace(PLURAL_SUFFIX, '')));
    const incomplete = [...bases].filter((base) => !hasPlural(base));
    expect(incomplete).toEqual([]);
    const uncounted = keys.filter((k) => bases.has(k.key) && !k.counted).map((k) => `${k.key}  (${k.file}:${k.line})`);
    expect(uncounted).toEqual([]);
  });
});
