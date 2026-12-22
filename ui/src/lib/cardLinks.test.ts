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
import { CARD_EXCERPT, cardClickAction, cardExcerpt } from './cardLinks';
import { renderMarkdown } from './markdown';

/**
 * Links on the cards (lib/cardLinks): a click on a link opens only the link,
 * anywhere else on the card the note opens, and a long note's card never
 * draws half an address as a link.
 */

const src = join(__dirname, '..');
const read = (path: string) => readFileSync(join(src, path), 'utf-8');

describe('cardClickAction', () => {
  const click = (p: Partial<Parameters<typeof cardClickAction>[0]>) =>
    cardClickAction({ selectable: true, selecting: false, onLink: false, modifier: false, ...p });

  it('a click on a link opens only the link', () => {
    expect(click({ onLink: true })).toBe('link');
    // Ctrl/Cmd on a link is the browser's: a tab in the background.
    expect(click({ onLink: true, modifier: true })).toBe('link');
    // A received note's card cannot be selected: its links open too.
    expect(click({ onLink: true, selectable: false })).toBe('link');
  });

  it('a click anywhere else opens the note, and Ctrl/Cmd-click selects', () => {
    expect(click({})).toBe('open');
    expect(click({ modifier: true })).toBe('select');
    expect(click({ modifier: true, selectable: false })).toBe('open');
  });

  it('while cards are being selected, every click selects, on a link too', () => {
    expect(click({ selecting: true })).toBe('select');
    expect(click({ selecting: true, onLink: true })).toBe('select');
    expect(click({ selecting: true, onLink: true, selectable: false })).toBe('link');
  });
});

describe('cardExcerpt', () => {
  const pad = (n: number) => 'x '.repeat(n / 2);

  it('a note that fits is drawn whole', () => {
    expect(cardExcerpt('short note')).toBe('short note');
    const exact = pad(CARD_EXCERPT);
    expect(cardExcerpt(exact)).toBe(exact);
  });

  it('a long note is cut where it was, with "..."', () => {
    const body = pad(CARD_EXCERPT) + 'more words after the cut';
    expect(cardExcerpt(body)).toBe(body.slice(0, CARD_EXCERPT) + '...');
    const word = 'a'.repeat(CARD_EXCERPT + 50);
    expect(cardExcerpt(word)).toBe(word.slice(0, CARD_EXCERPT) + '...');
  });

  it('an address the cut would split ends the excerpt before it', () => {
    const before = pad(CARD_EXCERPT - 20) + 'see ';
    const body = `${before}https://example.com/a/long/path/past/the/cut more`;
    const excerpt = cardExcerpt(body);
    expect(excerpt).toBe(`${before}...`);
    // So the card links no half address.
    expect(renderMarkdown(excerpt)).not.toContain('<a ');
    // Inside a markdown link or an autolink too.
    for (const shape of ['[my site](https://example.com/a/long/path/past/the/cut)', '<https://example.com/a/long/path/past/the/cut>']) {
      expect(renderMarkdown(cardExcerpt(`${before}${shape}`)), shape).not.toContain('<a ');
    }
  });

  it('an address that ends before the cut stays a link', () => {
    const body = `${pad(CARD_EXCERPT - 40)}https://example.com/whole ${pad(100)}`;
    expect(renderMarkdown(cardExcerpt(body))).toContain('href="https://example.com/whole"');
  });
});

describe('the card', () => {
  const card = read('components/NoteCard.tsx');

  it('draws its excerpt by cardExcerpt and decides a click by cardClickAction', () => {
    expect(card).toContain('renderMarkdown(cardExcerpt(body))');
    expect(card).toContain("onLink: !!(e.target as Element | null)?.closest?.('.note-card-preview a[href]')");
    expect(card).toContain("if (action === 'link') return;");
  });

  it('its links open in a new tab, cut off from the note: the sanitizer sets target, which DOMPurify drops', () => {
    // The renderer writes target="_blank", and the html
    // profile removes it. Unless the sanitizer sets it again,
    // a click would take the note's own tab to the other site.
    expect(read('lib/sanitizeHtml.ts')).toContain(
      "  if (node.tagName === 'A' && node.hasAttribute('href')) {\n"
      + "    node.setAttribute('target', '_blank');\n"
      + "    node.setAttribute('rel', 'noopener noreferrer');\n"
      + '  }',
    );
  });

  it('colours its links with the accent, readable on the card in both themes (AA, 4.5:1)', () => {
    expect(read('index.css')).toContain('.note-card-preview a[href] { color: var(--accent-color); text-decoration: underline; }');
    const theme = read('../../theme/generated/note.css').replace(/\/\*[\s\S]*?\*\//g, '');
    const blocks = {
      light: theme.match(/:root\s*\{([\s\S]*?)\}/)![1],
      dark: theme.match(/\.dark,[\s\S]*?\{([\s\S]*?)\}/)![1],
    };
    const luminance = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => {
        const c = parseInt(hex.slice(i, i + 2), 16) / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    for (const [mode, block] of Object.entries(blocks)) {
      const token = (name: string) => block.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`))![1];
      const [hi, lo] = [luminance(token('accent-color')), luminance(token('card-bg'))].sort((a, b) => b - a);
      expect((hi + 0.05) / (lo + 0.05), mode).toBeGreaterThanOrEqual(4.5);
    }
  });
});
