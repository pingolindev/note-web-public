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
 * The "Take a note…" box opens a new note wherever it is clicked, its edges
 * and corners included, not only in the middle. No click is made here, since
 * there is no browser: this reads the wiring that makes the clicks land.
 */
const read = (...p: string[]) => readFileSync(join(__dirname, '..', ...p), 'utf8');
const composer = read('components', 'NoteComposer.tsx');
const css = read('index.css');
/** Every top-level rule for exactly this selector, together. */
const rule = (selector: string) => {
  const bodies: string[] = [];
  for (let at = css.indexOf(`\n${selector} {`); at !== -1; at = css.indexOf(`\n${selector} {`, at + 1)) {
    bodies.push(css.slice(at, css.indexOf('}', at)));
  }
  expect(bodies.length, `${selector} rule`).toBeGreaterThan(0);
  return bodies.join('\n');
};

describe('the "Take a note…" box', () => {
  it('is one real button, named by its own words: Enter and Space open a note too', () => {
    expect(composer).toContain(`<button type="button" class="composer-placeholder" onClick={() => expandText()}>{t('composer.placeholder')}</button>`);
    // Not a span with a click handler, and no second name around it.
    expect(composer).not.toContain('<span class="composer-placeholder"');
    expect(composer).not.toMatch(/class="composer-collapsed"[^>]*(role=|aria-label=|tabIndex=|onClick=)/);
  });

  it('reaches the whole box, border, padding and corners, with the text cursor', () => {
    expect(rule('.composer-collapsed')).toMatch(/position: relative;/);
    const reach = rule('.composer-placeholder::before');
    expect(reach).toMatch(/position: absolute;/);
    expect(reach).toMatch(/inset: -1px;/);
    expect(reach).toMatch(/cursor: text;/);
    // Square: a rounded reach leaves the corners to the page behind it.
    expect(reach).not.toMatch(/border-radius/);
    expect(rule('.composer-placeholder')).toMatch(/cursor: text;/);
  });

  it('shows its focus ring round the box, with the box\'s corners, on a layer that takes no clicks', () => {
    const ring = rule('.composer-placeholder::after');
    expect(ring).toMatch(/inset: -1px;/);
    expect(ring).toMatch(/border-radius: 8px;/);
    expect(ring).toMatch(/pointer-events: none;/);
    expect(rule('.composer-placeholder:focus-visible::after')).toMatch(/outline: 2px solid var\(--accent-color\);/);
  });

  it('its quick buttons are drawn above it and do only their own thing', () => {
    expect(rule('.composer-quick-actions')).toMatch(/position: relative;[\s\S]*z-index: 1;/);
    expect(composer).toContain('onClick={(e) => { e.stopPropagation(); expandList(); }}');
    expect(composer).toContain('onClick={(e) => { e.stopPropagation(); expandBoard(); }}');
  });

  it('the note window still grows out of the row', () => {
    expect(composer).toContain("const expandText = (source?: Element) => props.onNew({ mode: 'text' }, source ?? row);");
    expect(composer).toContain('<div class="composer" ref={row}>');
  });
});
