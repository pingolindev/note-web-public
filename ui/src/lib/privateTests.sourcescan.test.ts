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
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

/**
 * The editor is published on its own, so a test that reads a file outside `ui/`
 * would fail for everyone who runs it there. Such a test is named
 * `*.private.test.ts`, which leaves it out of the published sources.
 */
const UI = join(__dirname, '..', '..');
const OUTSIDE = /['"`]crates['"`/]|Dockerfile\.ui|['"`]migrations['"`/]|['"`]docs['"`/]/;

function testsUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : testsUnder(path);
    return /\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

/** The code of a file without its comments, which may name anything. */
const codeOf = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');

describe('tests that read outside the editor', () => {
  it('are named as private ones', () => {
    const own = join('src', 'lib', 'privateTests.sourcescan.test.ts');
    const named = testsUnder(join(UI, 'src'))
      .filter((path) => !path.includes('.private.test.') && !path.endsWith(own))
      .filter((path) => OUTSIDE.test(codeOf(readFileSync(path, 'utf8'))))
      .map((path) => path.slice(UI.length + 1));
    expect(named).toEqual([]);
  });
});
