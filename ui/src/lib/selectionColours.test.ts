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
import { createRequire } from 'module';
import { SELECTION_ACCENT_PERCENT, SELECTION_SELECTOR } from './editorSelectionTheme';

/**
 * Selected text in the note editor stays readable in both themes.
 *
 * In dark mode it was not: CodeMirror's own focused-selection colour (#d7d4f0,
 * a light-theme colour) outranked ours, so near-white text sat on a near-white
 * highlight. See editorSelectionTheme.ts.
 */
const SRC = new URL('..', import.meta.url).pathname;
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const THEME = strip(readFileSync(join(SRC, '..', '..', 'theme', 'generated', 'note.css'), 'utf8'));

const rgb = (hex: string) => [0, 2, 4].map((i) => parseInt(hex.replace('#', '').slice(i, i + 2), 16));

function luminance([r, g, b]: number[]): number {
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrast(a: number[], b: number[]): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function token(name: string, mode: 'light' | 'dark'): string {
  const block = mode === 'light'
    ? THEME.match(/:root\s*\{([\s\S]*?)\}/)?.[1]
    : THEME.match(/\.dark,[\s\S]*?\{([\s\S]*?)\}/)?.[1];
  expect(block, `${mode} token block not found in note.css`).toBeTruthy();
  const v = block!.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`))?.[1];
  expect(v, `--${name} not defined in the ${mode} block`).toBeTruthy();
  return v!;
}

/** `color-mix(in srgb, accent P%, transparent)` painted over `surface`. */
function highlightOver(accent: number[], surface: number[]): number[] {
  const p = SELECTION_ACCENT_PERCENT / 100;
  return accent.map((a, i) => Math.round(a * p + surface[i] * (1 - p)));
}

describe('editor selection colour', () => {
  for (const mode of ['light', 'dark'] as const) {
    for (const surface of ['card-bg', 'bg-primary']) {
      it(`${mode} mode, on --${surface}: text readable on the highlight, highlight visible on the page`, () => {
        const bg = rgb(token(surface, mode));
        const hl = highlightOver(rgb(token('accent-color', mode)), bg);
        const text = rgb(token('text-primary', mode));
        expect(contrast(text, hl)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(hl, bg)).toBeGreaterThanOrEqual(1.3);
      });
    }
  }

  it('the rule matches the selector CodeMirror uses for a focused selection', () => {
    // CodeMirror's base theme, as shipped. If it ever changes this selector,
    // ours has to follow or lose to it again.
    const require = createRequire(import.meta.url);
    const cm = readFileSync(require.resolve('@codemirror/view'), 'utf8');
    expect(cm).toContain('"&light.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground"');
    expect(SELECTION_SELECTOR).toContain('&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground');
  });
});
