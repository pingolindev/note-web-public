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
import { join } from 'node:path';
import { type Tree, leaves } from './sources.testlib';
import { availableLanguages } from './index';
import { LANGUAGES } from './language';

/**
 * Every language has every key, and no other. Stricter than Track's snapshot
 * (track ui localeCoverage.test.ts), by choice: Note's screens are in French
 * for Quebec by law, so an English string added without its seven
 * translations fails here instead of showing English in a French screen.
 * scripts/i18n-missing.mjs lists what each language lacks.
 */

const DIR = join(__dirname, 'locales');
const read = (file: string) => new Map(leaves(JSON.parse(readFileSync(join(DIR, file), 'utf8')) as Tree));
const en = read('en.json');
const others = readdirSync(DIR).filter((f) => f.endsWith('.json') && f !== 'en.json').sort();

const PLACEHOLDER = /\{\w+\}/g;
const MARKUP = /<\/?[a-z][a-z0-9]*>/g;
const set = (s: string, re: RegExp) => [...new Set(s.match(re) ?? [])].sort().join(' ');
const sequence = (s: string, re: RegExp) => (s.match(re) ?? []).join(' ');

describe('locale coverage', () => {
  it('every English string is words', () => {
    expect([...en].filter(([, v]) => v.trim() === '').map(([k]) => k)).toEqual([]);
  });

  it('has all eight languages', () => {
    expect(['en.json', ...others].sort()).toEqual(LANGUAGES.map((l) => `${l}.json`).sort());
  });

  it('the page offers exactly the languages it has words for', () => {
    expect(availableLanguages().filter((l) => l !== 'en').map((l) => `${l}.json`).sort()).toEqual(others);
  });

  it('machineTranslated.json names only keys and languages that exist', () => {
    // The list of translations nobody has checked yet. A key that is gone, or a
    // language that is not here, would make it say less than it seems.
    const listed = JSON.parse(readFileSync(join(__dirname, 'machineTranslated.json'), 'utf8')) as Record<string, unknown>;
    const languages = Object.keys(listed).filter((k) => k !== 'about');
    expect(languages.every((l) => others.includes(`${l}.json`))).toBe(true);
    for (const lang of languages) {
      const keys = listed[lang] as string[];
      expect(keys.filter((k) => !en.has(k)), lang).toEqual([]);
      expect(new Set(keys).size, `${lang}: listed twice`).toBe(keys.length);
    }
  });

  for (const file of others) {
    const words = read(file);

    it(`${file}: has every key en.json has, and no other`, () => {
      expect([...en.keys()].filter((k) => !words.has(k)), 'missing').toEqual([]);
      expect([...words.keys()].filter((k) => !en.has(k)), 'not in en.json').toEqual([]);
    });

    it(`${file}: no empty translation`, () => {
      expect([...words].filter(([, v]) => v.trim() === '').map(([k]) => k)).toEqual([]);
    });

    it(`${file}: the same placeholders as the English`, () => {
      // translate() fills the names its caller passes, which are the English
      // string's: another name shows raw, and a dropped one loses the value.
      const differ = [...words].filter(([k, v]) => en.has(k) && set(v, PLACEHOLDER) !== set(en.get(k)!, PLACEHOLDER));
      expect(differ.map(([k, v]) => `${k}: ${set(v, PLACEHOLDER)} (en: ${set(en.get(k)!, PLACEHOLDER)})`)).toEqual([]);
    });

    it(`${file}: the same marked parts as the English`, () => {
      // <Marked> draws each tag with the renderer the code gives it.
      const differ = [...words].filter(([k, v]) => en.has(k) && set(v, MARKUP) !== set(en.get(k)!, MARKUP));
      expect(differ.map(([k, v]) => `${k}: ${sequence(v, MARKUP)} (en: ${sequence(en.get(k)!, MARKUP)})`)).toEqual([]);
    });
  }
});
