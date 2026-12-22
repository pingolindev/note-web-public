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

import { t } from './i18n';
import { isAndroidShell, isIosShell } from './offlineShell';
import TABLE_JSON from './helplines.json';

/**
 * The child helpline under a report's confirmation, for the region the device is set to.
 *
 * helplines.json is one table shared with Track web, Track for Android and Track for iOS: the same bytes in
 * each repo, its SHA-256 pinned in each app's test (helpline.test.ts here), its `about` the rule. A number
 * changes there, once for every app and language. The sentences are in the locale files
 * (`report.helpline.<line>`, the same words as Track web's `reports.helpline_<line>`), their {values} filled
 * from the table: a service's name and keyword as they are, and each number or address as a link.
 *
 * The region is the device's own setting, never its location: the region the app hands the page
 * (`window.__pingolinDevice.region`), else the region subtag of the first browser language that has one.
 * It is read when the line is shown, and nothing is sent or stored.
 */

/** A number to call, a number to text or an address, showing `shown`. */
export interface HelplineLink {
  shown: string;
  tel?: string;
  sms?: string;
  body?: string;
  web?: string;
}

/** One of a region's lines: the words (`line`), the values that fill them, and the languages it is for. */
export interface HelplineVariant {
  languages?: string[];
  line: string;
  values: Record<string, string | HelplineLink>;
}

interface Table {
  regions: Record<string, HelplineVariant[]>;
  default: HelplineVariant;
}

const TABLE = TABLE_JSON as unknown as Table;

/** A region as the table writes it, two letters or three digits in upper case; anything else is none. */
export function normalRegion(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase();
  return /^(?:[A-Z]{2}|\d{3})$/.test(code) ? code : null;
}

/** The region subtag of a language tag (fr-CA: CA, zh-Hans-CN: CN, es-419: 419), or null. */
function regionOfTag(tag: string): string | null {
  const parts = tag.split('-');
  if (!/^[A-Za-z]{2,8}$/.test(parts[0] ?? '')) return null;
  let at = 1;
  while (at <= 3 && at < parts.length && /^[A-Za-z]{3}$/.test(parts[at])) at++; // extended language
  if (at < parts.length && /^[A-Za-z]{4}$/.test(parts[at])) at++; // script
  return at < parts.length ? normalRegion(parts[at]) : null;
}

/** The region of the first language tag that has one. */
export function regionFromLanguages(tags: readonly string[]): string | null {
  for (const tag of tags) {
    const region = regionOfTag(tag);
    if (region) return region;
  }
  return null;
}

type DeviceWindow = { __pingolinDevice?: { region?: unknown; phoneLinks?: unknown } };

function shellDevice(): DeviceWindow['__pingolinDevice'] {
  return (globalThis as DeviceWindow).__pingolinDevice;
}

/** The region the device is set to: the app's (inside the Note apps), else the browser languages'. */
export function deviceRegion(): string | null {
  const shell = normalRegion(shellDevice()?.region);
  if (shell) return shell;
  const nav = globalThis.navigator;
  if (!nav) return null;
  return regionFromLanguages(nav.languages?.length ? nav.languages : nav.language ? [nav.language] : []);
}

/**
 * The line for a region in the language shown: the first of the region's variants for that language,
 * else its variant for any language. A region not in the table, or none, gets the default line, which
 * names no number.
 */
export function helplineFor(region: unknown, shownLanguage: string): HelplineVariant {
  const code = normalRegion(region);
  const variants = code ? TABLE.regions[code] : undefined;
  if (!variants) return TABLE.default;
  const primary = shownLanguage.split('-')[0].toLowerCase();
  return (
    variants.find((v) => v.languages?.includes(primary)) ?? variants.find((v) => !v.languages) ?? TABLE.default
  );
}

/** Each line's words with their {values} still in (static keys, so the key checks see every one). */
const WORDS: Record<string, () => string> = {
  default: () => t('report.helpline.default'),
  au: () => t('report.helpline.au'),
  ca: () => t('report.helpline.ca'),
  gb: () => t('report.helpline.gb'),
  jp: () => t('report.helpline.jp'),
  kr: () => t('report.helpline.kr'),
  nz: () => t('report.helpline.nz'),
  us: () => t('report.helpline.us'),
  us_es: () => t('report.helpline.us_es'),
};

/** The lines that have words, for the tests. */
export const HELPLINE_LINES = Object.keys(WORDS);

/** The line's words in the language shown, with its {values} still in. */
export function helplineTemplate(variant: HelplineVariant): string {
  return (WORDS[variant.line] ?? WORDS.default)();
}

/**
 * Where a link goes. A text opens with its keyword in the message: `?&body=` is the form both Android and
 * iOS read (iOS takes `&body=`, Android the query's `body`).
 */
export function helplineHref(link: HelplineLink): string | null {
  if (link.web) return link.web;
  if (link.tel) return `tel:${link.tel}`;
  if (link.sms) return link.body ? `sms:${link.sms}?&body=${encodeURIComponent(link.body)}` : `sms:${link.sms}`;
  return null;
}

/**
 * Whether a tapped number can open the phone's dialler or messages. A browser opens tel: and sms: itself;
 * inside the Note apps the WebView does not, and the app has to (`phoneLinks` in the device snapshot).
 * Without that the numbers are shown as text, so a tap never leaves the page on an error.
 */
export function phoneLinksOpen(): boolean {
  if (!isAndroidShell() && !isIosShell()) return true;
  return shellDevice()?.phoneLinks === true;
}

/** A piece of the line: text, or a link (`number` for tel: and sms:, kept on one line). */
export interface HelplinePiece {
  text: string;
  href?: string;
  number?: boolean;
}

function valuePiece(value: string | HelplineLink | undefined, written: string, numbersOpen: boolean): HelplinePiece {
  if (value === undefined) return { text: written }; // a value the table lacks shows as written, so the gap is noticed
  if (typeof value === 'string') return { text: value };
  const href = helplineHref(value);
  if (!href) return { text: value.shown };
  if (value.web) return { text: value.shown, href };
  return numbersOpen ? { text: value.shown, href, number: true } : { text: value.shown, number: true };
}

/** The line in pieces, as it is drawn: the words, and each {value} as text or a link. */
export function helplinePieces(variant: HelplineVariant, numbersOpen: boolean = phoneLinksOpen()): HelplinePiece[] {
  const words = helplineTemplate(variant);
  const pieces: HelplinePiece[] = [];
  let at = 0;
  for (const m of words.matchAll(/\{(\w+)\}/g)) {
    const start = m.index ?? 0;
    if (start > at) pieces.push({ text: words.slice(at, start) });
    pieces.push(valuePiece(variant.values[m[1]], m[0], numbersOpen));
    at = start + m[0].length;
  }
  if (at < words.length) pieces.push({ text: words.slice(at) });
  return pieces;
}

/** The line as the reader sees it, in plain text. */
export function helplineText(variant: HelplineVariant): string {
  return helplinePieces(variant, false).map((p) => p.text).join('');
}
