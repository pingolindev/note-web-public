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
import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * An open note's title is large; a card's title keeps its own
 * smaller size.
 * The open note's title is 28px in the app's face, above
 * the editor's 20px h1; a card's title stays 18px over its 16px preview.
 */
const css = readFileSync(join(new URL('..', import.meta.url).pathname, 'index.css'), 'utf8');
const rule = (selector: string): string => {
  const at = css.indexOf(`\n${selector} {`);
  expect(at, selector).toBeGreaterThan(-1);
  return css.slice(at, css.indexOf('}', at));
};
const px = (block: string): number => Number(/font-size: (\d+)px/.exec(block)?.[1]);

describe('note titles', () => {
  it("a card's title stays as it was: 18px, weight 600, line height 1.3", () => {
    const title = rule('.note-card-title');
    expect(px(title)).toBe(18);
    expect(title).toContain('font-weight: 600;');
    expect(title).toContain('line-height: 1.3;');
    expect(title).toContain('margin-bottom: 6px;');
    expect(px(rule('.note-card-preview'))).toBe(16);
  });

  it("a word longer than the card breaks inside it, and only such a word", () => {
    const title = rule('.note-card-title');
    expect(title).toContain('overflow-wrap: break-word;');
    // `anywhere` would also change how wide a title can be squeezed, and so
    // the layout of titles whose words fit.
    expect(title).not.toContain('overflow-wrap: anywhere');
    expect(title).not.toMatch(/word-break:/);
  });

  it("the open note's title is 28px, above a 20px heading in its text, in the app's face", () => {
    const title = rule('.note-modal-title');
    expect(px(title)).toBe(28);
    expect(title).toContain('font-family: inherit;');
    expect(px(rule('.md-live-preview h1'))).toBeLessThan(28);
  });
});
