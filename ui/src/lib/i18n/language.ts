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
 * Which language the page is in. Pure: no Solid, no DOM, so the rule is
 * tested on its own (language.test.ts) and the reactive half (index.ts) only
 * feeds it.
 *
 * The rule, in order:
 *
 * 1. Inside the Note apps, the app's language: `window.__pingolinDevice.language`,
 *    which both shells write at document start and again, with
 *    `pingolin-device-changed`, when it changes. When the shell sends one, it
 *    decides: a language this page does not have is English, as the app's own
 *    screens are then.
 * 2. In a browser (or a shell from before the field), the language the
 *    account chose (auth's preferences, accountChoice below): with
 *    `language_chosen` true it decides, English included; with it false,
 *    nothing was chosen. An auth from before the field answers 'en' for every
 *    account that never chose (its column's default), so a plain 'en' without
 *    the field counts as not chosen. Track web reads it the same way (track
 *    ui lib/i18n/browserLanguage.ts chosenLanguage), so both pick alike.
 * 3. The browser's languages, first match wins (navigator.languages).
 * 4. English.
 */

/** The languages this page has, as auth's preferences name them. */
export const LANGUAGES = ['en', 'fr', 'de', 'es', 'ja', 'ko', 'pt', 'zh'] as const;
export type Language = (typeof LANGUAGES)[number];

/**
 * The BCP 47 tag of each language as the page says it is in (`<html lang>`).
 * Portuguese is Brazilian and Chinese is Simplified, as in Track and the
 * account portal.
 */
export const PAGE_LANGUAGE: Record<Language, string> = {
  en: 'en',
  fr: 'fr',
  de: 'de',
  es: 'es',
  ja: 'ja',
  ko: 'ko',
  pt: 'pt-BR',
  zh: 'zh-Hans',
};

/** Traditional Chinese: a script or a region that writes it. This page has none. */
const TRADITIONAL = new Set(['hant', 'tw', 'hk', 'mo']);

export function isLanguage(value: unknown): value is Language {
  return typeof value === 'string' && (LANGUAGES as readonly string[]).includes(value);
}

/**
 * The language of ours a BCP 47 tag names, or null. Case and `_` are
 * forgiven ("pt_BR", "ZH-hans"). Chinese is ours only when it is Simplified:
 * "zh", "zh-Hans", "zh-CN", "zh-SG"; "zh-Hant", "zh-TW", "zh-HK" and "zh-MO"
 * are not, so a Traditional reader gets the next language they read rather
 * than a script they did not ask for.
 */
export function matchLanguage(tag: unknown): Language | null {
  if (typeof tag !== 'string') return null;
  const parts = tag.trim().replace(/_/g, '-').toLowerCase().split('-').filter(Boolean);
  const base = parts[0];
  if (!isLanguage(base)) return null;
  if (base === 'zh' && parts.slice(1).some((p) => TRADITIONAL.has(p))) return null;
  return base;
}

/**
 * The language the account chose, from auth's preferences answer, or null when
 * it chose none: `language_chosen` true decides ('en' included), false means
 * none, and without the field a plain 'en' is auth's default, not a choice.
 */
export function accountChoice(preferences: unknown): Language | null {
  const p = (preferences && typeof preferences === 'object' ? preferences : {}) as Record<string, unknown>;
  const language = isLanguage(p.language) ? p.language : null;
  if (!language) return null;
  if (p.language_chosen === true) return language;
  if (p.language_chosen === false) return null;
  return language === 'en' ? null : language;
}

/** What the page knows when it picks. Each part may be missing. */
export interface LanguageSources {
  /** `__pingolinDevice.language` (or `.locale`) as the shell wrote it; undefined when the shell wrote none (or there is no shell). */
  shell?: unknown;
  /** The language the account chose (accountChoice), when the page has read it; null or undefined when none. */
  account?: unknown;
  /** navigator.languages (or [navigator.language]). */
  browser?: readonly unknown[];
}

/** The language to show (see the header for the rule). */
export function chooseLanguage(sources: LanguageSources): Language {
  if (typeof sources.shell === 'string') return matchLanguage(sources.shell) ?? 'en';
  if (isLanguage(sources.account)) return sources.account;
  for (const tag of sources.browser ?? []) {
    const lang = matchLanguage(tag);
    if (lang) return lang;
  }
  return 'en';
}

/**
 * The tag dates and numbers are written in: the tag that chose the language
 * when it names a region ("fr-CA" writes Canadian dates), else the page's
 * own tag. Never a tag of another language.
 */
export function formattingTag(lang: Language, chosenBy: unknown): string {
  if (typeof chosenBy === 'string' && matchLanguage(chosenBy) === lang) {
    const tag = chosenBy.trim().replace(/_/g, '-');
    try {
      return Intl.getCanonicalLocales(tag)[0] ?? PAGE_LANGUAGE[lang];
    } catch {
      return PAGE_LANGUAGE[lang];
    }
  }
  return PAGE_LANGUAGE[lang];
}

/**
 * The tag that picked `lang` from `sources`, for formattingTag. The account
 * names a language without a region, so the browser's tag for the same
 * language gives the region when it has one ("fr" chosen, "fr-CA" browser).
 */
export function chosenTag(lang: Language, sources: LanguageSources): unknown {
  if (typeof sources.shell === 'string') return sources.shell;
  return (sources.browser ?? []).find((tag) => matchLanguage(tag) === lang);
}
