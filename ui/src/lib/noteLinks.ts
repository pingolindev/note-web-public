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

/**
 * Links in a note: which addresses open, and where they sit in a line.
 *
 * A link in a note is a hyperlink in Preview and Hybrid. A note
 * can be someone else's (a share), so the address behind a link
 * is its author's choice, not ours. Only the web and mail open
 * (http, https, mailto); anything else stays text. javascript:
 * and data: would run in the app's origin, which holds the
 * decrypted notes, and file:, intent:, blob: and the rest reach
 * into the device.
 *
 * One rule for every reader of it: the editor's decorations
 * (markdownDecorations), the renderer behind the cards and the drawn tables
 * (markdown.ts), the sanitizer's hook (sanitizeHtml) and the tap that opens a
 * link (linkOpen).
 */

/**
 * The attribute the editor keeps a drawn link's address in
 * (markdownDecorations' link mark), read back by the tap that opens it
 * (linkOpen).
 */
export const LINK_ATTRIBUTE = 'data-href';

/** The schemes a link opens, as `URL.protocol` writes them. */
const OPENS = new Set(['http:', 'https:', 'mailto:']);

/**
 * Characters no address we open may hold: controls, every kind of space, and
 * the invisible and direction marks that can make one address read as
 * another.
 */
const NOT_IN_ADDRESS = /[\u0000-\u0020\u007f-\u00a0\u00ad\u061c\u1680\u180e\u2000-\u200f\u2028-\u202f\u205f-\u206f\u3000\ufeff]/;

/**
 * The address a link opens, as the note writes it, or null when it does not
 * open: a scheme other than http, https and mailto, a web address without a
 * host, a mail link without an address, or a character no address has. It is
 * read here by the browser's own parser (URL), the one that reads it again
 * when the link opens, so what passes is what opens.
 */
export function linkHref(raw: string): string | null {
  const text = raw.trim();
  if (!text || NOT_IN_ADDRESS.test(text)) return null;
  const scheme = /^[a-z][a-z0-9+.-]*:/i.exec(text);
  if (!scheme || !OPENS.has(scheme[0].toLowerCase())) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (!OPENS.has(url.protocol)) return null;
  if (url.protocol === 'mailto:') return url.pathname || url.search ? text : null;
  return url.hostname ? text : null;
}

/** A link found in a line: [from, to) in the line's text, and what it opens. */
export interface LinkSpan {
  from: number;
  to: number;
  href: string;
}

/** CommonMark's two autolink shapes: `<scheme:…>` and `<name@example.com>`. */
const URI_AUTOLINK = /^[a-z][a-z0-9+.-]{1,31}:[^\s<>]*$/i;
const EMAIL_AUTOLINK = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i;

/** What an autolink opens, from the text between its brackets, or null. */
export function autolinkHref(inner: string): string | null {
  if (URI_AUTOLINK.test(inner)) return linkHref(inner);
  if (EMAIL_AUTOLINK.test(inner)) return linkHref(`mailto:${inner}`);
  return null;
}

/**
 * The autolinks in `text` that open (`<https://…>`, `<mailto:…>`,
 * `<name@example.com>`), each from its `<` to just past its `>`. One that
 * does not open (`<javascript:…>`) is left out, and stays text. A \x00 (the
 * callers' mark for a span already taken, such as inline code) is never part
 * of one.
 */
export function autolinkSpans(text: string): LinkSpan[] {
  const out: LinkSpan[] = [];
  for (const m of text.matchAll(/<([^\s<>\x00]+)>/g)) {
    const href = autolinkHref(m[1]);
    if (href) out.push({ from: m.index!, to: m.index! + m[0].length, href });
  }
  return out;
}

/**
 * A web address typed as it is. It ends at a space, `<`, `>`, a backslash, a
 * \x00, or CJK punctuation and full-width forms (。、「」（）！), which close an
 * address in Japanese and Chinese where English would put a space. A
 * backslash is where an escape starts, which the renderer has turned into a
 * character of its own by then, so both readers stop there.
 */
const BARE_URL = /https?:\/\/[^\s<>\\\x00\u3000-\u303f\uff00-\uffef]+/gi;

/** A character that, just before `http`, makes it the middle of a longer word. */
const MID_WORD = /[A-Za-z0-9/@.\-:%+=&#]/;

/**
 * Punctuation after an address that belongs to the sentence (GFM's rule, and
 * quotes): "see https://example.com." links without its full stop.
 */
const TRAILING = '.,:;!?\'"*_~';
const CLOSERS: Record<string, string> = { ')': '(', ']': '[', '}': '{' };

/** `url` without the sentence's trailing punctuation, nor a closing bracket it never opened. */
function trimAddressEnd(url: string): string {
  let end = url.length;
  for (;;) {
    const ch = url[end - 1];
    if (end > 0 && TRAILING.includes(ch)) {
      end -= 1;
      continue;
    }
    const opener = CLOSERS[ch];
    if (opener) {
      const body = url.slice(0, end);
      if (body.split(ch).length > body.split(opener).length) {
        end -= 1;
        continue;
      }
    }
    return url.slice(0, end);
  }
}

/**
 * The bare web addresses in `text` that open ("see https://example.com/a"),
 * without the punctuation after them, and not where `http` is the middle of a
 * longer word. Addresses in a span the caller already took (a \x00 run) are
 * not found.
 */
export function bareUrlSpans(text: string): LinkSpan[] {
  const out: LinkSpan[] = [];
  for (const m of text.matchAll(BARE_URL)) {
    const from = m.index!;
    if (from > 0 && MID_WORD.test(text[from - 1])) continue;
    const url = trimAddressEnd(m[0]);
    const href = linkHref(url);
    if (href) out.push({ from, to: from + url.length, href });
  }
  return out;
}
