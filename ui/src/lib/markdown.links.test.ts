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
import { EditorState } from '@codemirror/state';
import { renderMarkdown } from './markdown';
import { blockScanCache, buildDecorations } from './markdownDecorations';
import { LINK_ATTRIBUTE } from './noteLinks';

/**
 * Links as the renderer draws them: the cards, and the tables the note window
 * draws (tableField).
 *
 * A link in a note is a hyperlink in Preview and Hybrid.
 * The renderer refuses the same targets the editor does (lib/noteLinks) and
 * finds the same autolinks and bare addresses, so a card, a table in the note
 * window and the text around it all draw the same links.
 */

/** The addresses of the anchors in `html`, in order, as the browser reads them. */
const hrefs = (html: string) =>
  [...html.matchAll(/<a href="([^"]*)"/g)].map((m) => m[1].replace(/&amp;/g, '&').replace(/&quot;/g, '"'));

describe('markdown links on the cards', () => {
  it('a web or mail link opens in a new tab, cut off from the page', () => {
    const html = renderMarkdown('[docs](https://example.com/d) and [write](mailto:a@example.com)');
    expect(hrefs(html)).toEqual(['https://example.com/d', 'mailto:a@example.com']);
    expect(html.match(/target="_blank" rel="noopener noreferrer"/g)).toHaveLength(2);
  });

  it('any other target leaves the label as text, with no anchor at all', () => {
    for (const target of ['javascript:alert(1)', 'data:text/html,x', 'vbscript:x', 'file:///etc/passwd', 'intent://x#Intent;end', 'blob:https://e.example/1', 'tel:+15551234567', '/relative', 'www.example.com', 'https://']) {
      const html = renderMarkdown(`[click me](${target})`);
      expect(html, target).not.toContain('<a');
      expect(html, target).toContain('click me');
      expect(html, target).not.toContain('href');
    }
  });

  it('an address with quotes or an ampersand cannot leave its attribute', () => {
    const html = renderMarkdown('[x](https://example.com/?a=1&b="q"onmouseover="alert(1))');
    expect(html).not.toMatch(/"\s*onmouseover/);
    expect(html).toContain('href="https://example.com/?a=1&amp;b=&quot;q&quot;onmouseover=&quot;alert(1"');
  });

  it('a code span in a label is drawn inside the link', () => {
    expect(renderMarkdown('[`npm ci`](https://example.com/n)')).toBe(
      '<div><a href="https://example.com/n" target="_blank" rel="noopener noreferrer"><code>npm ci</code></a></div>',
    );
    expect(renderMarkdown('[`x`](javascript:alert)')).toBe('<div><code>x</code></div>');
  });

  it('a note holding the stash\'s own \\x00n\\x00 shape renders, and ends', () => {
    for (const body of ['[a\x000\x00](https://example.com)', '\x009\x00 `c`', '[\x001\x00](https://e.example) [`k`](https://f.example)']) {
      expect(() => renderMarkdown(body), JSON.stringify(body)).not.toThrow();
    }
  });

});

describe('bare addresses and autolinks, on the cards and in drawn tables', () => {
  it('a bare address is a link, without the punctuation after it', () => {
    expect(renderMarkdown('see https://example.com/a.')).toBe(
      '<div>see <a href="https://example.com/a" target="_blank" rel="noopener noreferrer">https://example.com/a</a>.</div>',
    );
  });

  it('an autolink is a link to its address, without the brackets', () => {
    expect(renderMarkdown('<https://example.com/a> <someone@example.com>')).toBe(
      '<div><a href="https://example.com/a" target="_blank" rel="noopener noreferrer">https://example.com/a</a> '
      + '<a href="mailto:someone@example.com" target="_blank" rel="noopener noreferrer">someone@example.com</a></div>',
    );
  });

  it('an autolink that does not open stays as typed', () => {
    expect(renderMarkdown('<javascript:alert(1)>')).toBe('<div>&lt;javascript:alert(1)&gt;</div>');
  });

  it('an ampersand is one character of the address, escaped once in the page', () => {
    const html = renderMarkdown('https://example.com/?a=1&b=2');
    expect(html).toBe(
      '<div><a href="https://example.com/?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">https://example.com/?a=1&amp;b=2</a></div>',
    );
  });

  it('an address in code is code', () => {
    expect(renderMarkdown('`https://example.com/a`')).toBe('<div><code>https://example.com/a</code></div>');
  });

  it('an address in a link\'s label belongs to that link', () => {
    expect(hrefs(renderMarkdown('[https://a.example](https://b.example)'))).toEqual(['https://b.example']);
  });

  it('underscores and stars in an address are not emphasis; emphasis around one is', () => {
    expect(renderMarkdown('https://example.com/_x_/a*b*c')).not.toMatch(/<em>|<strong>/);
    expect(renderMarkdown('**https://example.com/a**')).toBe(
      '<div><strong><a href="https://example.com/a" target="_blank" rel="noopener noreferrer">https://example.com/a</a></strong></div>',
    );
  });

  it('a backslash escape ends an address, as in the editor', () => {
    expect(hrefs(renderMarkdown('https://example.com/a\\_b'))).toEqual(['https://example.com/a']);
  });

  it('a callout holds its links, in its title and its lines', () => {
    const html = renderMarkdown('> [!note] See https://example.com/t\n> and [docs](https://example.com/d)\n>\n> <https://example.com/a>');
    expect(html).toContain('<div class="callout callout-note">');
    expect(hrefs(html)).toEqual(['https://example.com/t', 'https://example.com/d', 'https://example.com/a']);
  });

  it('a table cell holds its links', () => {
    const html = renderMarkdown('| site | mail |\n|---|---|\n| https://example.com/t | <a@example.com> |');
    expect(html).toContain('<td><a href="https://example.com/t" target="_blank" rel="noopener noreferrer">https://example.com/t</a></td>');
    expect(hrefs(html)).toEqual(['https://example.com/t', 'mailto:a@example.com']);
  });
});

describe('the note window\'s text, its tables and the cards find the same links', () => {
  // Each line read by the editor's decorations and by the renderer: the same
  // addresses, in the same order.
  const lines = [
    'see https://example.com/a, then http://b.example/x?y=1&z=2#w.',
    '[docs](https://example.com/d) and <https://example.com/e> and <someone@example.com>',
    '(https://en.wikipedia.org/wiki/Mercury_(planet)) and "https://example.com/q"',
    '**https://example.com/bold** _https://example.com/it_ ~~https://example.com/s~~',
    '`https://example.com/code` [x](javascript:alert) <javascript:x> xhttps://example.com',
    '詳細はhttps://example.com/ja。',
    '> [!note] See https://example.com/callout and [docs](https://example.com/cd) or <https://example.com/ca>',
  ];

  function editorHrefs(line: string): string[] {
    blockScanCache.doc = null;
    blockScanCache.scan = null;
    const view = { state: EditorState.create({ doc: line }), visibleRanges: [{ from: 0, to: line.length }] };
    const out: string[] = [];
    buildDecorations(view as never, 'preview').between(0, line.length, (_f, _t, d) => {
      const href = d.spec.attributes?.[LINK_ATTRIBUTE];
      if (href) out.push(href);
    });
    return out;
  }

  for (const line of lines) {
    it(line, () => {
      expect(hrefs(renderMarkdown(line))).toEqual(editorHrefs(line));
    });
  }
});
