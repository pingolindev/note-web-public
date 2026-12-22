#!/usr/bin/env node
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

/**
 * What each language lacks next to en.json, and what else differs: the keys
 * it has not translated, keys en.json no longer has, and placeholders or
 * marked parts that are not the English string's. localeCoverage.test.ts
 * fails on any of these; this lists them all at once.
 *
 *   node scripts/i18n-missing.mjs           every language
 *   node scripts/i18n-missing.mjs fr de     those
 *
 * Track's web app has the same script (track ui scripts/i18n-missing.mjs).
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const LOCALES = join(dirname(fileURLToPath(import.meta.url)), '../src/lib/i18n/locales');
const PLACEHOLDER = /\{\w+\}/g;
const MARKUP = /<\/?[a-z][a-z0-9]*>/g;

/** [dotted key, value] for every string in a nested locale object, in file order. */
function leaves(node, prefix = '') {
  return Object.entries(node).flatMap(([k, v]) => {
    const key = prefix ? `${prefix}.${k}` : k;
    return v && typeof v === 'object' ? leaves(v, key) : [[key, v]];
  });
}

const read = (name) => new Map(leaves(JSON.parse(readFileSync(join(LOCALES, `${name}.json`), 'utf8'))));
const set = (s, re) => [...new Set(typeof s === 'string' ? s.match(re) ?? [] : [])].sort().join(' ');

const en = read('en');
const named = process.argv.slice(2);
const languages = (named.length ? named : readdirSync(LOCALES).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)))
  .filter((l) => l !== 'en')
  .sort();

for (const lang of languages) {
  let words;
  try {
    words = read(lang);
  } catch {
    console.log(`${lang}: no ${lang}.json`);
    continue;
  }
  const missing = [...en.keys()].filter((k) => typeof words.get(k) !== 'string' || words.get(k).trim() === '');
  const extra = [...words.keys()].filter((k) => !en.has(k));
  const placeholders = [...words.keys()].filter((k) => en.has(k) && set(words.get(k), PLACEHOLDER) !== set(en.get(k), PLACEHOLDER));
  const markup = [...words.keys()].filter((k) => en.has(k) && set(words.get(k), MARKUP) !== set(en.get(k), MARKUP));
  console.log(`${lang}: ${en.size - missing.length} of ${en.size} keys translated`);
  if (missing.length) console.log(`  missing (${missing.length}):\n${missing.map((k) => `    ${k}`).join('\n')}`);
  if (extra.length) console.log(`  not in en.json (${extra.length}): ${extra.join(', ')}`);
  for (const k of placeholders) console.log(`  placeholders differ: ${k}: ${set(words.get(k), PLACEHOLDER)} (en: ${set(en.get(k), PLACEHOLDER)})`);
  for (const k of markup) console.log(`  marked parts differ: ${k}: ${set(words.get(k), MARKUP)} (en: ${set(en.get(k), MARKUP)})`);
}
