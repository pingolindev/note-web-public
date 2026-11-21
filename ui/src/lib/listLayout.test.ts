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

/**
 * The list layout lives in three files that nothing else binds.
 *
 * stores/settings.ts puts a class on <html>; index.css turns the board into one
 * column under it; index.html does the same to the boot skeleton, which has to
 * carry its own copy because it paints before the stylesheet arrives. A rename
 * in one of them, or a width changed in one, fails silently: the setting
 * still saves and the button still lights up, and the list simply does not
 * appear, or the skeleton jumps sideways when the app takes over. Source scan,
 * the same shape as bootSkeletonWidth.test.ts.
 */
const SRC = join(__dirname, '..');
const CSS = readFileSync(join(SRC, 'index.css'), 'utf-8');
const HTML = readFileSync(join(SRC, '..', 'index.html'), 'utf-8');
const SETTINGS = readFileSync(join(SRC, 'stores', 'settings.ts'), 'utf-8');
const ENTRY = readFileSync(join(SRC, 'index.tsx'), 'utf-8');

const CLASS = /export const LIST_LAYOUT_CLASS = '([a-z-]+)'/.exec(SETTINGS)?.[1];

const ruleBody = (text: string, selector: string) => {
  const i = text.indexOf(selector);
  expect(i, `${selector} not found`).toBeGreaterThan(-1);
  return text.slice(i, text.indexOf('}', i));
};
const px = (body: string, prop: string) => {
  const m = new RegExp(`(?:^|[\\s;{])${prop}:\\s*(\\d+)px`).exec(body);
  return m ? Number(m[1]) : NaN;
};

describe('the list layout', () => {
  it('has one class name, and the store toggles exactly that one', () => {
    expect(CLASS, 'LIST_LAYOUT_CLASS is gone from stores/settings.ts').toBeTruthy();
    expect(SETTINGS).toMatch(/classList\.toggle\(LIST_LAYOUT_CLASS, layout === 'list'\)/);
  });

  it('turns the board into one column, and the phone rule cannot win it back', () => {
    // `html.` in front makes these outrank the bare `.notes-grid` /
    // `.keep-main` rules, including the phone's two columns, wherever they sit.
    expect(ruleBody(CSS, `html.${CLASS} .notes-grid {`))
      .toMatch(/grid-template-columns:\s*minmax\(0,\s*1fr\)/);
    expect(px(ruleBody(CSS, `html.${CLASS} .keep-main {`), 'max-width')).toBeGreaterThan(0);
  });

  it('comes after the rules it overrides, which the skeleton tests read by first match', () => {
    expect(CSS.indexOf(`html.${CLASS} .keep-main {`)).toBeGreaterThan(CSS.indexOf('.keep-main {'));
    expect(CSS.indexOf(`html.${CLASS} .notes-grid {`)).toBeGreaterThan(CSS.indexOf('.notes-grid {'));
    expect(HTML.indexOf(`.${CLASS} .bs-main {`)).toBeGreaterThan(HTML.indexOf('.bs-main {'));
    expect(HTML.indexOf(`.${CLASS} .bs-grid {`)).toBeGreaterThan(HTML.indexOf('.bs-grid {'));
  });

  it('is the column the composer already is, so everything shares one left edge', () => {
    // The board's cap is the composer plus the container's padding on both
    // sides: notices, composer, tabs, filters and cards all start at one x.
    const cap = px(ruleBody(CSS, `html.${CLASS} .keep-main {`), 'max-width');
    const padding = px(ruleBody(CSS, '.keep-main {'), 'padding');
    const composer = px(ruleBody(CSS, '.composer {'), 'max-width');
    expect(padding).toBe(16);
    expect(cap).toBe(composer + 2 * padding);
  });

  it('is drawn by the boot skeleton too, at the same width', () => {
    expect(ruleBody(HTML, `.${CLASS} .bs-grid {`)).toMatch(/grid-template-columns:\s*minmax\(0,\s*1fr\)/);
    expect(px(ruleBody(HTML, `.${CLASS} .bs-main {`), 'max-width'))
      .toBe(px(ruleBody(CSS, `html.${CLASS} .keep-main {`), 'max-width'));
  });

  it('is on <html> before the first render: the entry imports the store itself', () => {
    // NotesView imports the store too, but it is a lazy chunk: left to it, the
    // class would arrive after the boot skeleton had drawn the grid.
    expect(ENTRY).toMatch(/^import '\.\/stores\/settings';$/m);
    expect(ENTRY.indexOf("import './stores/settings';")).toBeLessThan(ENTRY.indexOf('render('));
  });
});
