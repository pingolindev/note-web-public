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
 * Words written into the code instead of the locale files, for the files
 * named (or all of src/): the same reading hardcodedStrings.test.ts holds the
 * app to, before the exceptions it allows (src/lib/i18n/untranslated.json).
 *
 *     node scripts/i18n-scan.ts src/components/NoteCard.tsx src/lib/family.ts
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { scanSource } from '../src/lib/i18n/scan.ts';

const SRC = resolve(import.meta.dirname, '..', 'src');

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sources(path, out);
    else if (/\.tsx?$/.test(name) && !/\.(test|spec)\.tsx?$/.test(name) && !name.endsWith('.d.ts')) out.push(path);
  }
  return out;
}

const named = process.argv.slice(2).map((p) => resolve(p));
const files = named.length ? named : sources(SRC);
let total = 0;
for (const path of files) {
  const { findings } = scanSource(relative(SRC, path), readFileSync(path, 'utf8'));
  for (const f of findings) console.log(`${f.file}:${f.line}\t${f.kind}\t${f.text.slice(0, 140)}`);
  total += findings.length;
}
console.log(`${total} finding(s) in ${files.length} file(s)`);
