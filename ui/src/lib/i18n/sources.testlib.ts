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

/** Shared by the i18n tests: the app's source files, scanned once (scan.ts). */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { type Finding, type KeyUse, scanSource } from './scan';

export const SRC = join(__dirname, '..', '..');

/** Every file the app is built from: .ts and .tsx under src/, not tests, not declarations. */
export function appSources(dir: string = SRC, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) appSources(path, out);
    else if (/\.tsx?$/.test(name) && !/\.(test|spec|testlib)\.tsx?$/.test(name) && !name.endsWith('.d.ts')) out.push(path);
  }
  return out;
}

let cache: { findings: Finding[]; keys: KeyUse[] } | null = null;

/** Every finding and every t() key in the app, file paths relative to src/. */
export function scanApp(): { findings: Finding[]; keys: KeyUse[] } {
  if (cache) return cache;
  const findings: Finding[] = [];
  const keys: KeyUse[] = [];
  for (const path of appSources()) {
    const r = scanSource(relative(SRC, path), readFileSync(path, 'utf8'));
    findings.push(...r.findings);
    keys.push(...r.keys);
  }
  cache = { findings, keys };
  return cache;
}

export type Tree = { [key: string]: string | Tree };

/** [dotted key, value] for every string in a locale tree, in file order. */
export function leaves(tree: Tree, prefix = ''): [string, string][] {
  return Object.entries(tree).flatMap(([k, v]) => {
    const key = prefix ? `${prefix}.${k}` : k;
    return typeof v === 'string' ? [[key, v] as [string, string]] : leaves(v, key);
  });
}

/** Plural forms a key may carry (translate.ts). */
export const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/;
