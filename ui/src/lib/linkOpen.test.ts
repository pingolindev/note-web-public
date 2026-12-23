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
import { readFileSync } from 'fs';
import { join } from 'path';
import { LONG_PRESS_MS, isTap } from './linkOpen';
import { LINK_ATTRIBUTE } from './noteLinks';

/**
 * A tap on a link opens it; a long press or a scroll does not (lib/linkOpen).
 * The opening itself needs a DOM and a browser, so it is not covered here: it
 * has to be checked in the note window in a browser and on a phone.
 */

const src = join(__dirname, '..');
const read = (path: string) => readFileSync(join(src, path), 'utf-8');

describe('isTap', () => {
  const press = { x: 100, y: 200, at: 1_000 };

  it('a quick lift where the finger went down is a tap', () => {
    expect(isTap(press, 100, 200, 1_100)).toBe(true);
    expect(isTap(press, 106, 207, 1_000 + LONG_PRESS_MS)).toBe(true);
  });

  it('a long press is not: it selects words', () => {
    expect(isTap(press, 100, 200, 1_000 + LONG_PRESS_MS + 1)).toBe(false);
  });

  it('a finger that travelled is not: it scrolled', () => {
    expect(isTap(press, 100, 211, 1_050)).toBe(false);
    expect(isTap(press, 89, 200, 1_050)).toBe(false);
  });
});

describe('the pieces are wired together', () => {
  it('the note editor installs the link handler', () => {
    expect(read('components/NoteEditor.tsx')).toMatch(/^\s+linkClicks,$/m);
  });

  it('the stylesheet shows the pointer on the attribute the editor writes', () => {
    expect(read('index.css')).toContain(`.cm-md-link[${LINK_ATTRIBUTE}] { cursor: pointer; }`);
  });

  it('drawn tables open a tapped link', () => {
    expect(read('lib/tableField.ts')).toContain("linkAddressAt(target, box, 'a[href]', 'href')");
  });
});
