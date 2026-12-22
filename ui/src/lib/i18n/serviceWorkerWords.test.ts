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
import { readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';
import { join } from 'node:path';
import { translate } from './translate';
import { availableLanguages } from './index';
import { matchLanguage } from './language';

/**
 * public/sw.js shows a web push reminder in the browser's language. It cannot
 * import the locale files, so it keeps the two strings in a table of its own;
 * this holds that table to `serviceWorker.*` in every language, and its pick
 * of language to the page's rule (language.ts).
 */

const SW = readFileSync(join(__dirname, '..', '..', '..', 'public', 'sw.js'), 'utf8');
const between = SW.slice(SW.indexOf('/* words */') + '/* words */'.length, SW.indexOf('/* /words */'));
const table = JSON.parse(between) as Record<string, Words>;
interface Words { title: string; body: string; cardTitle: string; cardBody: string }
const DIR = join(__dirname, 'locales');
const languages = readdirSync(DIR).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort();

/** sw.js's reminderWords(), run with a given navigator. */
function pick(languagesOfBrowser: string[] | undefined): Words {
  const start = SW.indexOf('const REMINDER_WORDS');
  const end = SW.indexOf('\n}\n', SW.indexOf('function reminderWords()')) + 3;
  const self = languagesOfBrowser ? { navigator: { languages: languagesOfBrowser, language: languagesOfBrowser[0] } } : {};
  return vm.runInNewContext(`${SW.slice(start, end)}\nreminderWords();`, { self }) as Words;
}

describe("the service worker's reminder words", () => {
  it('has every language the page has, and no other', () => {
    expect(Object.keys(table).sort()).toEqual(languages);
    expect(availableLanguages().slice().sort()).toEqual(languages);
  });

  it('are the locale files\' words, in each language', () => {
    for (const lang of languages) {
      const words = JSON.parse(readFileSync(join(DIR, `${lang}.json`), 'utf8')) as {
        serviceWorker: { reminderTitle: string; reminderBody: string; cardTitle: string; cardBody: string };
      };
      expect(table[lang], lang).toEqual({
        title: words.serviceWorker.reminderTitle,
        body: words.serviceWorker.reminderBody,
        cardTitle: words.serviceWorker.cardTitle,
        cardBody: words.serviceWorker.cardBody,
      });
    }
    // English through the app's own lookup too, so the keys are the ones it reads.
    expect(table.en).toEqual({
      title: translate('en', 'serviceWorker.reminderTitle'),
      body: translate('en', 'serviceWorker.reminderBody'),
      cardTitle: translate('en', 'serviceWorker.cardTitle'),
      cardBody: translate('en', 'serviceWorker.cardBody'),
    });
  });

  it("picks the browser's first language the page has, as the page does", () => {
    const cases: string[][] = [['fr-CA', 'en'], ['it', 'de-AT'], ['zh-TW', 'ja'], ['zh-Hans-CN'], ['it'], []];
    for (const browser of cases) {
      const lang = browser.map(matchLanguage).find((l) => l && languages.includes(l)) ?? 'en';
      expect(pick(browser), browser.join(',')).toEqual(table[lang]);
    }
    expect(pick(undefined)).toEqual(table.en);
  });
});
