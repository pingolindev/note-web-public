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
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Tree, leaves } from './sources.testlib';

/**
 * A corrected translation stays corrected (reviewed.json). A merge can put
 * the old words back without anyone noticing, as happened to a Korean fix on
 * the website; here an undone correction fails the suite. A later change to
 * a guarded string changes its entry in reviewed.json in the same
 * commit.
 */

interface Fix { lang: string; key: string; finding: string; is?: string; has?: string[]; not?: string[] }
const { fixes } = JSON.parse(readFileSync(join(__dirname, 'reviewed.json'), 'utf8')) as { fixes: Fix[] };
const words = (lang: string) => new Map(leaves(JSON.parse(readFileSync(join(__dirname, 'locales', `${lang}.json`), 'utf8')) as Tree));

describe('corrected wordings', () => {
  it('are listed, each saying what it guards and why', () => {
    expect(fixes.length).toBeGreaterThan(0);
    for (const f of fixes) {
      expect(f.finding.trim().length, JSON.stringify(f)).toBeGreaterThan(5);
      expect(f.is !== undefined || (f.has?.length ?? 0) > 0 || (f.not?.length ?? 0) > 0, JSON.stringify(f)).toBe(true);
    }
  });

  it('are all still in the locale files', () => {
    const undone: string[] = [];
    for (const f of fixes) {
      const value = words(f.lang).get(f.key);
      if (value === undefined) {
        undone.push(`${f.lang} ${f.key}: the key is gone (${f.finding})`);
        continue;
      }
      if (f.is !== undefined && value !== f.is) undone.push(`${f.lang} ${f.key}: ${JSON.stringify(value)}, not ${JSON.stringify(f.is)} (${f.finding})`);
      for (const part of f.has ?? []) {
        if (!value.includes(part)) undone.push(`${f.lang} ${f.key}: lost ${JSON.stringify(part)} (${f.finding})`);
      }
      for (const part of f.not ?? []) {
        if (value.includes(part)) undone.push(`${f.lang} ${f.key}: ${JSON.stringify(part)} is back (${f.finding})`);
      }
    }
    expect(undone, 'a reviewed fix was undone: put it back, or change reviewed.json with the review that changed it').toEqual([]);
  });
});
