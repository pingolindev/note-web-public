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
import { askKeyboardToResizeContent } from './keyboardResizesContent';

const SERVED = 'width=device-width, initial-scale=1';
const page = (content: string | null) => {
  const meta = content === null ? null : { content };
  return { doc: { querySelector: (sel: string) => (sel === 'meta[name="viewport"]' ? meta : null) } as unknown as Pick<Document, 'querySelector'>, meta };
};

describe('the page gets shorter for a phone keyboard in Chrome too', () => {
  it('a Chromium browser or app is asked to resize the page', () => {
    const { doc, meta } = page(SERVED);
    expect(askKeyboardToResizeContent(doc, { virtualKeyboard: {} })).toBe(true);
    expect(meta!.content).toBe(`${SERVED}, interactive-widget=resizes-content`);
  });

  it('WebKit (Safari, Note for iPhone) is left as it is: it does not know the key', () => {
    const { doc, meta } = page(SERVED);
    expect(askKeyboardToResizeContent(doc, {})).toBe(false);
    expect(meta!.content).toBe(SERVED);
  });

  it('asked once only, and nothing without a viewport tag', () => {
    const { doc, meta } = page(`${SERVED}, interactive-widget=resizes-content`);
    expect(askKeyboardToResizeContent(doc, { virtualKeyboard: {} })).toBe(false);
    expect(meta!.content).toBe(`${SERVED}, interactive-widget=resizes-content`);
    expect(askKeyboardToResizeContent(page(null).doc, { virtualKeyboard: {} })).toBe(false);
  });

  it('the served tag has no such key (WebKit logs an error for it), and the page asks before it draws', () => {
    const html = readFileSync(join(__dirname, '..', '..', 'index.html'), 'utf8');
    expect(html).toContain(`<meta name="viewport" content="${SERVED}" />`);
    expect(html).not.toContain('interactive-widget');
    const entry = readFileSync(join(__dirname, '..', 'index.tsx'), 'utf8');
    expect(entry.indexOf('askKeyboardToResizeContent();')).toBeGreaterThan(0);
    expect(entry.indexOf('askKeyboardToResizeContent();')).toBeLessThan(entry.indexOf('render('));
  });
});
