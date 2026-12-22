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
 * The page's words: `t('notes.emptyTrash')`.
 *
 * `t` reads the language signal on every call, so a component that renders a
 * translation follows a switch without being told, and code outside the
 * component tree (a store wording an error) words it in the language shown
 * at that moment. Never call it at a module's top level: the words would be
 * frozen in whatever language was loaded first (hardcodedStrings.test.ts
 * fails on it).
 *
 * Which language: language.ts. English is bundled; another language's words
 * are one chunk each, fetched when chosen. Until they arrive the page stays
 * in the language it shows, and `<html lang>` always says the one shown.
 */

import { createSignal } from 'solid-js';
import { type Language, type LanguageSources, LANGUAGES, PAGE_LANGUAGE, accountChoice, chooseLanguage, chosenTag, formattingTag, isLanguage } from './language';
import { type Dictionary, type Params, addDictionary, hasDictionary, translate } from './translate';

export type { Language } from './language';
export type { Params } from './translate';

/**
 * One chunk per language. A language without a loader is not offered: the
 * choice falls to English, never to a language whose words are missing.
 */
const LOADERS: Partial<Record<Language, () => Promise<{ default: unknown }>>> = {
  fr: () => import('./locales/fr.json'),
  de: () => import('./locales/de.json'),
  es: () => import('./locales/es.json'),
  ja: () => import('./locales/ja.json'),
  ko: () => import('./locales/ko.json'),
  pt: () => import('./locales/pt.json'),
  zh: () => import('./locales/zh.json'),
};

/** The languages the page can show now. */
export function availableLanguages(): Language[] {
  return LANGUAGES.filter((lang) => lang === 'en' || LOADERS[lang] !== undefined);
}

const [shown, setShown] = createSignal<Language>('en');
const [formatTag, setFormatTag] = createSignal<string>('en');

/** The language the page is showing. */
export const language = shown;

/** The tag dates and numbers are written in (`Intl`, `toLocaleDateString`). */
export const localeTag = formatTag;

/** The BCP 47 tag of the language shown ("fr", "pt-BR", "zh-Hans"), as `<html lang>` says it. */
export function shownLanguageTag(): string {
  return PAGE_LANGUAGE[shown()];
}

/** The words for `key` in the language shown (translate.ts). */
export function t(key: string, params?: Params): string {
  return translate(shown(), key, params);
}

/** `<html lang>`: the language shown, for screen readers and CJK glyph choice. */
export function applyPageLanguage(doc: { documentElement: { lang: string } } | null | undefined, lang: Language): void {
  if (doc) doc.documentElement.lang = PAGE_LANGUAGE[lang];
}

/** The language the account chose, as this browser last read it (language.ts, step 2). Swept at sign-out (crypto.ts). */
export const ACCOUNT_LANGUAGE_KEY = 'pingolin_note_language';

type DeviceWindow = { __pingolinDevice?: { language?: unknown; locale?: unknown } };

let sources: LanguageSources = {};
/** The latest choice: a dictionary that arrives late is shown only if it is still the one wanted. */
let wanted: Language = 'en';

async function load(lang: Language): Promise<boolean> {
  if (hasDictionary(lang)) return true;
  const loader = LOADERS[lang];
  if (!loader) return false;
  try {
    const mod = await loader();
    addDictionary(lang, mod.default as Dictionary);
    return true;
  } catch {
    // A chunk that would not load: the page stays in the language it shows.
    return false;
  }
}

/** Choose again from `sources` and show the result once its words are here. */
async function choose(): Promise<void> {
  let lang = chooseLanguage(sources);
  if (!availableLanguages().includes(lang)) lang = 'en';
  wanted = lang;
  if (!(await load(lang)) || wanted !== lang) return;
  setFormatTag(formattingTag(lang, chosenTag(lang, sources)));
  setShown(lang);
  applyPageLanguage(typeof document === 'undefined' ? null : document, lang);
}

/** The app's language as the shell wrote it: `language`, or `locale` (the same value under another name). */
function readShell(): unknown {
  if (typeof window === 'undefined') return undefined;
  const device = (window as unknown as DeviceWindow).__pingolinDevice;
  if (!device || typeof device !== 'object') return undefined;
  return typeof device.language === 'string' ? device.language : device.locale;
}

function readBrowser(): readonly string[] {
  if (typeof navigator === 'undefined') return [];
  return navigator.languages?.length ? navigator.languages : navigator.language ? [navigator.language] : [];
}

function readCachedAccount(): Language | undefined {
  try {
    const kept = localStorage.getItem(ACCOUNT_LANGUAGE_KEY);
    return isLanguage(kept) ? kept : undefined;
  } catch {
    return undefined;
  }
}

/** How long the first paint waits for a language's words before it shows English. */
const FIRST_WORDS_WAIT_MS = 3000;

let ready: Promise<void> = Promise.resolve();

/** Settles once the first language's words are in (or the wait is over): App.tsx holds the skeleton until then. */
export function languageReady(): Promise<void> {
  return ready;
}

/** Whether the shell named the app's language, which then decides (the account's is not read). */
export function shellDecidesLanguage(): boolean {
  return typeof readShell() === 'string';
}

/**
 * Pick the first language and start fetching its words (index.tsx, before
 * anything renders). Resolves when they are in, or after FIRST_WORDS_WAIT_MS:
 * a chunk that is slow to come keeps English on screen until it does, never a
 * blank page. Listens for the shell's `pingolin-device-changed` and the
 * browser's `languagechange`, so a language changed while the page is open
 * takes over without a reload.
 */
export function startLanguage(): Promise<void> {
  sources = { shell: readShell(), account: readCachedAccount(), browser: readBrowser() };
  if (typeof window !== 'undefined') {
    window.addEventListener('pingolin-device-changed', () => {
      sources = { ...sources, shell: readShell() };
      void choose();
    });
    window.addEventListener('languagechange', () => {
      sources = { ...sources, browser: readBrowser() };
      void choose();
    });
  }
  const first = choose();
  ready = Promise.race([first, new Promise<void>((resolve) => setTimeout(resolve, FIRST_WORDS_WAIT_MS))]);
  return ready;
}

/**
 * Auth's preferences answer: the language the account chose, if it chose one
 * (language.ts accountChoice). Kept for the next start, so a browser whose own
 * language differs does not flash it first.
 */
export function followAccountLanguage(preferences: unknown): void {
  const choice = accountChoice(preferences);
  try {
    if (choice) localStorage.setItem(ACCOUNT_LANGUAGE_KEY, choice);
    else localStorage.removeItem(ACCOUNT_LANGUAGE_KEY);
  } catch {
    // Storage refused: this page still follows it.
  }
  if ((sources.account ?? null) === choice) return;
  sources = { ...sources, account: choice ?? undefined };
  void choose();
}

/** Tests only: English, nothing chosen, nothing listening. */
export function resetLanguageForTests(lang: Language = 'en'): void {
  sources = {};
  wanted = lang;
  setShown(lang);
  setFormatTag(PAGE_LANGUAGE[lang]);
}
