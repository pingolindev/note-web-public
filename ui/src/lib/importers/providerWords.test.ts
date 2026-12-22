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
import { providerSpecs } from './providerSpecs';
import { providerWords } from './providerWords';

/**
 * The import page words each provider from the locale files; the SDK's spec
 * is where the English comes from. Tests run in English, so each provider's
 * words here are the spec's, word for word: a change in the SDK's English
 * fails until en.json (and its seven translations) follow, and a provider the
 * SDK adds fails until the page has words for it.
 */
describe("the import page's words for each provider", () => {
  it('are the spec\'s English, word for word', () => {
    expect(providerSpecs.length).toBeGreaterThan(0);
    for (const spec of providerSpecs) {
      expect(providerWords(spec), spec.id).toEqual({
        name: spec.display_name,
        instructions: spec.instructions_markdown,
        caveats: spec.caveats,
      });
    }
  });

  it('come from the locale files for every provider the spec lists', () => {
    const source = readFileSync(join(__dirname, 'providerWords.ts'), 'utf8');
    for (const spec of providerSpecs) expect(source, spec.id).toContain(`case '${spec.id}':`);
  });

  it('show the page in the language shown, never the spec\'s English, on the import page', () => {
    const view = readFileSync(join(__dirname, '..', '..', 'pages', 'ImportView.tsx'), 'utf8');
    expect(view).not.toMatch(/\.display_name|instructions_markdown|spec\.caveats/);
  });
});
