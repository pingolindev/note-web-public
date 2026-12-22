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

import { describe, it, expect, beforeEach } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import type { EditorMode } from '../stores/settings';
import {
  atomicRangesOf, blockScanCache, buildDecorations, editorFocusEffect, revealLineExtension,
} from './markdownDecorations';
import { LINK_ATTRIBUTE } from './noteLinks';

/**
 * Links as the editor draws them in Preview and Hybrid.
 *
 * A link in a note is a hyperlink in Preview and Hybrid.
 * A link that opens is a span carrying its address (LINK_ATTRIBUTE), which
 * lib/linkOpen opens on a tap. Its target decides: http, https and mailto
 * open; any other leaves the label as plain text. On a line Hybrid shows as
 * markdown, a link keeps its colour and loses its address: a tap there edits.
 */

interface Drawn {
  /** The text the link covers. */
  text: string;
  /** What a tap opens, or null for a link that only looks like one. */
  href: string | null;
}

function view(doc: string, focusedAt?: number) {
  blockScanCache.doc = null;
  blockScanCache.scan = null;
  let state = EditorState.create({ doc, extensions: [revealLineExtension] });
  if (focusedAt !== undefined) {
    state = state.update({ selection: EditorSelection.cursor(focusedAt) }).state;
    state = state.update({ effects: editorFocusEffect.of(true) }).state;
  }
  return { state, visibleRanges: [{ from: 0, to: doc.length }] } as never as { state: EditorState };
}

/** Every link-styled range in `doc` under `mode`. */
function links(doc: string, mode: EditorMode, focusedAt?: number): Drawn[] {
  const v = view(doc, focusedAt);
  const out: Drawn[] = [];
  buildDecorations(v as never, mode).between(0, doc.length, (from, to, d) => {
    if (d.spec.class === 'cm-md-link') {
      out.push({ text: doc.slice(from, to), href: d.spec.attributes?.[LINK_ATTRIBUTE] ?? null });
    }
  });
  return out;
}

/** The text of `doc` a reader sees in `mode`: hidden ranges taken out. */
function shown(doc: string, mode: EditorMode, focusedAt?: number): string {
  const v = view(doc, focusedAt);
  const hidden: Array<[number, number]> = [];
  atomicRangesOf(buildDecorations(v as never, mode)).between(0, doc.length, (from, to) => {
    hidden.push([from, to]);
  });
  let out = '';
  for (let i = 0; i < doc.length; i++) {
    if (!hidden.some(([a, b]) => i >= a && i < b)) out += doc[i];
  }
  return out;
}

beforeEach(() => {
  blockScanCache.doc = null;
  blockScanCache.scan = null;
});

describe('markdown links', () => {
  it('a web or mail link is a link, its syntax hidden', () => {
    for (const mode of ['preview', 'hybrid'] as const) {
      expect(links('see [the docs](https://example.com/d) now', mode)).toEqual([
        { text: 'the docs', href: 'https://example.com/d' },
      ]);
      expect(links('[write](mailto:a@example.com)', mode)).toEqual([
        { text: 'write', href: 'mailto:a@example.com' },
      ]);
      expect(shown('see [the docs](https://example.com/d) now', mode)).toBe('see the docs now');
    }
  });

  it('a link with any other target is plain text, its syntax still hidden', () => {
    // No parentheses inside: the editor's link ends at the first `)`.
    for (const target of ['javascript:alert%281%29', 'JavaScript:void0', 'data:text/html,x', 'file:///etc/passwd', 'intent://x#Intent;end', 'blob:x', '/relative', 'www.example.com', 'https://']) {
      const doc = `[click me](${target})`;
      for (const mode of ['preview', 'hybrid'] as const) {
        expect(links(doc, mode), `${target} ${mode}`).toEqual([]);
        expect(shown(doc, mode), `${target} ${mode}`).toBe('click me');
      }
    }
  });

  it('an image is never a link', () => {
    expect(links('![chart](https://example.com/c.png)', 'preview')).toEqual([]);
  });
});

describe('autolinks', () => {
  it('<address> is a link to it, the brackets hidden', () => {
    expect(links('go <https://example.com/a> now', 'preview')).toEqual([
      { text: 'https://example.com/a', href: 'https://example.com/a' },
    ]);
    expect(shown('go <https://example.com/a> now', 'preview')).toBe('go https://example.com/a now');
    expect(links('<someone@example.com>', 'preview')).toEqual([
      { text: 'someone@example.com', href: 'mailto:someone@example.com' },
    ]);
  });

  it('an autolink that does not open stays as typed', () => {
    expect(links('<javascript:alert(1)>', 'preview')).toEqual([]);
    expect(shown('<javascript:alert(1)>', 'preview')).toBe('<javascript:alert(1)>');
  });
});

describe('bare addresses', () => {
  it('an address in text is a link, without the punctuation after it', () => {
    expect(links('see https://example.com/a. Then', 'preview')).toEqual([
      { text: 'https://example.com/a', href: 'https://example.com/a' },
    ]);
  });

  it('works in headings, lists, checklists and quotes', () => {
    for (const doc of ['# https://example.com/a', '- https://example.com/a', '- [ ] https://example.com/a', '> https://example.com/a', '1. https://example.com/a']) {
      expect(links(doc, 'preview'), doc).toEqual([{ text: 'https://example.com/a', href: 'https://example.com/a' }]);
    }
  });

  it('is not parsed as emphasis: an underscore or a star in it stays', () => {
    const doc = 'https://example.com/_private_/x*y*z';
    expect(shown(doc, 'preview')).toBe(doc);
    expect(links(doc, 'preview')).toEqual([{ text: doc, href: doc }]);
  });

  it('emphasis around an address still applies', () => {
    expect(links('**https://example.com/a**', 'preview')).toEqual([
      { text: 'https://example.com/a', href: 'https://example.com/a' },
    ]);
    expect(shown('**https://example.com/a**', 'preview')).toBe('https://example.com/a');
  });

  it('inside inline code or a code block it is code, not a link', () => {
    expect(links('`https://example.com/a`', 'preview')).toEqual([]);
    expect(links('```\nhttps://example.com/a\n```', 'preview')).toEqual([]);
  });

  it('inside a link it belongs to the link', () => {
    expect(links('[https://a.example](https://b.example)', 'preview')).toEqual([
      { text: 'https://a.example', href: 'https://b.example' },
    ]);
  });
});

describe('Markdown mode draws nothing', () => {
  it('no link, no hidden syntax', () => {
    const doc = 'see [x](https://example.com) and https://example.com and <https://example.com>';
    expect(links(doc, 'markdown')).toEqual([]);
    expect(shown(doc, 'markdown')).toBe(doc);
  });
});

describe('the line Hybrid shows as markdown', () => {
  const doc = 'first [x](https://a.example) https://b.example\nsecond [y](https://c.example)';

  it('keeps the colour but not the address: a tap there edits', () => {
    // The caret on line 1, in a focused editor.
    const drawn = links(doc, 'hybrid', 2);
    expect(drawn).toEqual([
      { text: 'x', href: null },
      { text: 'https://b.example', href: null },
      { text: 'y', href: 'https://c.example' },
    ]);
    // Line 1 shows its markdown; line 2 stays drawn.
    expect(shown(doc, 'hybrid', 2)).toBe('first [x](https://a.example) https://b.example\nsecond y');
  });

  it('Preview draws the caret line too: every link opens', () => {
    expect(links(doc, 'preview', 2).map((l) => l.href)).toEqual([
      'https://a.example', 'https://b.example', 'https://c.example',
    ]);
  });
});

describe('callouts', () => {
  const doc = [
    '> [!note] See https://example.com/t and [docs](https://example.com/d)',
    '> more <https://example.com/a> and **bold**',
    '>',
    '> last https://example.com/l',
  ].join('\n');

  it('the links in its title and its lines are drawn, in Preview and Hybrid', () => {
    for (const mode of ['preview', 'hybrid'] as const) {
      expect(links(doc, mode).map((l) => l.href), mode).toEqual([
        'https://example.com/t', 'https://example.com/d', 'https://example.com/a', 'https://example.com/l',
      ]);
    }
  });

  it('its text is drawn like a quote\'s: markers hidden, the callout label in place of `> [!note]`', () => {
    expect(shown(doc, 'preview')).toBe(
      'See https://example.com/t and docs\nmore https://example.com/a and bold\n\nlast https://example.com/l');
  });

  it('on the line Hybrid shows as markdown a link is text', () => {
    // The caret on the callout's second line.
    const at = doc.indexOf('more');
    expect(links(doc, 'hybrid', at).map((l) => l.href)).toEqual([
      'https://example.com/t', 'https://example.com/d', null, 'https://example.com/l',
    ]);
  });
});

describe('no hidden range takes a line break', () => {
  // CodeMirror refuses a replace decoration over a line break from a plugin,
  // and the editor then does not open at all: a callout's bare `>` line did
  // that (it hid two characters of a one-character line).
  const docs = [
    '> [!note] Title\n>\n> second paragraph',
    '> [!tip]\n>\n>',
    '> [!warning] W\n> a\n>',
    '# H\n- [ ] x [l](https://example.com)\n> quote <https://example.com>\n```\ncode\n```\n1. one\n\n---\ntext https://example.com.',
  ];
  for (const doc of docs) {
    it(JSON.stringify(doc), () => {
      for (const mode of ['preview', 'hybrid'] as const) {
        for (const focusedAt of [undefined, 0, doc.length]) {
          const v = view(doc, focusedAt);
          buildDecorations(v as never, mode).between(0, doc.length, (from, to, d) => {
            if ((d as unknown as { isReplace?: boolean }).isReplace) {
              expect(doc.slice(from, to), `${mode} ${focusedAt} [${from}, ${to})`).not.toContain('\n');
            }
          });
        }
      }
    });
  }
});
