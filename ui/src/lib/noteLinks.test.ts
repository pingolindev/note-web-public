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
import { autolinkHref, autolinkSpans, bareUrlSpans, linkHref } from './noteLinks';

/**
 * Which addresses in a note open, and where links sit in a line.
 *
 * A link in a note is a hyperlink in Preview and Hybrid. A shared note's
 * author picks its addresses, so only http, https and mailto open;
 * everything else stays text.
 */

/** A character by its code point, so the invisible ones are visible in the source. */
const ch = (code: number) => String.fromCharCode(code);

/** The links bareUrlSpans finds in `text`, as the text each one covers. */
const bare = (text: string) => bareUrlSpans(text).map((s) => text.slice(s.from, s.to));

describe('linkHref: the schemes a note may open', () => {
  it('opens the web and mail, written as the note writes them', () => {
    for (const url of [
      'https://example.com',
      'http://example.com/a/b?q=1&r=2#frag',
      'HTTPS://EXAMPLE.COM/Path',
      'https://192.168.1.1:8443/admin',
      'http://localhost:3000/x',
      'https://例え.jp/パス',
      'mailto:someone@example.com',
      'mailto:someone@example.com?subject=Hi',
    ]) {
      expect(linkHref(url), url).toBe(url);
    }
  });

  it('trims the spaces around an address', () => {
    expect(linkHref('  https://example.com ')).toBe('https://example.com');
  });

  it('refuses every other scheme', () => {
    for (const url of [
      'javascript:alert(1)',
      'JavaScript:alert(1)',
      ' javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:msgbox(1)',
      'file:///etc/passwd',
      'intent://scan/#Intent;scheme=zxing;package=com.example;end',
      'blob:https://example.com/0a1b2c',
      'filesystem:https://example.com/temporary/x',
      'ftp://example.com/file',
      'tel:+15551234567',
      'sms:+15551234567',
      'about:blank',
      'chrome://settings',
      'content://com.android.contacts/contacts',
      'market://details?id=com.example',
      'pingolin-settings://open',
    ]) {
      expect(linkHref(url), url).toBeNull();
    }
  });

  it('refuses an address with no scheme: relative, protocol-relative, or a bare host', () => {
    for (const url of ['/notes/1', '//evil.example/x', 'www.example.com', 'example.com', '#top', '?q=1', '']) {
      expect(linkHref(url), url).toBeNull();
    }
  });

  it('refuses a web address with no host, and a mail link with no address', () => {
    for (const url of ['https://', 'http://', 'https:///', 'mailto:', 'mailto: ']) {
      expect(linkHref(url), url).toBeNull();
    }
  });

  it('refuses a scheme split by a control character or a space', () => {
    // Browsers drop tabs and newlines inside a URL, which is how `java\tscript:`
    // gets past a check that reads the string as typed.
    for (const url of ['java\tscript:alert(1)', 'java\nscript:alert(1)', `java${ch(0)}script:alert(1)`]) {
      expect(linkHref(url), JSON.stringify(url)).toBeNull();
    }
  });

  it('refuses invisible and direction characters inside an address', () => {
    for (const code of [0x00a0, 0x00ad, 0x200b, 0x200e, 0x202e, 0x2066, 0xfeff, 0x3000]) {
      const url = `https://exam${ch(code)}ple.com/`;
      expect(linkHref(url), code.toString(16)).toBeNull();
    }
    expect(linkHref('https://example.com/a b')).toBeNull();
  });

  it('refuses what the URL parser refuses', () => {
    for (const url of ['https://example.com:99999/', 'http://[::1/', 'https://exa mple.com']) {
      expect(linkHref(url), url).toBeNull();
    }
  });
});

describe('autolinks: <address>', () => {
  it('a web or mail autolink opens its address', () => {
    expect(autolinkHref('https://example.com/a')).toBe('https://example.com/a');
    expect(autolinkHref('mailto:a@example.com')).toBe('mailto:a@example.com');
  });

  it('an e-mail address in brackets opens a mail', () => {
    expect(autolinkHref('someone@example.com')).toBe('mailto:someone@example.com');
    expect(autolinkHref('first.last+tag@sub.example.org')).toBe('mailto:first.last+tag@sub.example.org');
  });

  it('an autolink with any other scheme, or none, does not open', () => {
    for (const inner of ['javascript:alert(1)', 'data:text/html,x', 'file:///x', 'intent://x', 'foo', 'b', 'not an@address']) {
      expect(autolinkHref(inner), inner).toBeNull();
    }
  });

  it('finds each autolink from its < to past its >', () => {
    const text = 'see <https://a.example> and <b@c.example>, not <javascript:x> or <i>';
    expect(autolinkSpans(text).map((s) => [text.slice(s.from, s.to), s.href])).toEqual([
      ['<https://a.example>', 'https://a.example'],
      ['<b@c.example>', 'mailto:b@c.example'],
    ]);
  });

  it('never runs through a span the caller already took', () => {
    expect(autolinkSpans('<https://a.example\x00\x00>')).toEqual([]);
  });
});

describe('bare addresses: https://… typed as it is', () => {
  it('finds an address in a sentence', () => {
    expect(bare('see https://example.com/a for more')).toEqual(['https://example.com/a']);
    expect(bare('https://example.com')).toEqual(['https://example.com']);
    expect(bare('two: http://a.example and https://b.example/x?y=1&z=2#w')).toEqual([
      'http://a.example', 'https://b.example/x?y=1&z=2#w',
    ]);
  });

  it('leaves the sentence its punctuation', () => {
    for (const tail of ['.', ',', ':', ';', '!', '?', '...', '"', "'", '*', '_', '~', '**', '?!']) {
      expect(bare(`go to https://example.com/a${tail}`), tail).toEqual(['https://example.com/a']);
    }
    // Inside the address, punctuation stays.
    expect(bare('https://example.com/a.b,c;d!e?f=g')).toEqual(['https://example.com/a.b,c;d!e?f=g']);
  });

  it('keeps a bracket the address opened, and leaves one it did not', () => {
    expect(bare('(see https://example.com/a)')).toEqual(['https://example.com/a']);
    expect(bare('https://en.wikipedia.org/wiki/Mercury_(planet)')).toEqual([
      'https://en.wikipedia.org/wiki/Mercury_(planet)',
    ]);
    expect(bare('(https://en.wikipedia.org/wiki/Mercury_(planet))')).toEqual([
      'https://en.wikipedia.org/wiki/Mercury_(planet)',
    ]);
    expect(bare('[https://example.com/a]')).toEqual(['https://example.com/a']);
  });

  it('starts after a space, punctuation, a marker or another script, not mid-word', () => {
    expect(bare('xhttps://example.com')).toEqual([]);
    expect(bare('a/https://example.com')).toEqual([]);
    expect(bare('**https://example.com**')).toEqual(['https://example.com']);
    expect(bare('_https://example.com_')).toEqual(['https://example.com']);
    expect(bare('"https://example.com"')).toEqual(['https://example.com']);
    // Japanese and Chinese put no space before an address, nor after one:
    // their punctuation closes it.
    expect(bare('詳細はhttps://example.com/ja。')).toEqual(['https://example.com/ja']);
    expect(bare('（https://example.com/zh）見て')).toEqual(['https://example.com/zh']);
    expect(bare('「https://example.com/a」、')).toEqual(['https://example.com/a']);
  });

  it('ends at a space, an angle bracket, a backslash or a span already taken', () => {
    expect(bare('https://example.com/a b')).toEqual(['https://example.com/a']);
    expect(bare('https://example.com/a<b>')).toEqual(['https://example.com/a']);
    expect(bare('https://example.com/a\\_b')).toEqual(['https://example.com/a']);
    expect(bare('https://example.com/a\x00\x00b')).toEqual(['https://example.com/a']);
  });

  it('is no link without a host', () => {
    expect(bare('https:// and http://.')).toEqual([]);
  });

  it('only finds http and https', () => {
    expect(bare('ftp://example.com javascript:alert(1) mailto:a@example.com www.example.com')).toEqual([]);
  });

  it('hands each one the address it opens', () => {
    expect(bareUrlSpans('see https://example.com/a.')).toEqual([
      { from: 4, to: 25, href: 'https://example.com/a' },
    ]);
  });
});
