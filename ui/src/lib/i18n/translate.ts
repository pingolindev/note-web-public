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
 * The lookup and fill half of the words, with no Solid and no DOM: tests call
 * `translate` itself, so there is one mechanism and nothing to keep in step.
 * Track's web app works the same way (track ui lib/i18n/translate.ts): nested
 * keys ("notes.emptyTrash"), `{name}` placeholders filled in one pass, English
 * when a language lacks a key, and the key itself when English lacks it too.
 *
 * Plurals: a key called with a numeric `count` is looked up as `key_one`,
 * `key_other` (and `key_many` where a language has one) by Intl.PluralRules,
 * so French says "1 note" and "0 note" while English says "0 notes".
 */

import en from './locales/en.json';
import { type Language, PAGE_LANGUAGE } from './language';

export type Dictionary = { [key: string]: string | Dictionary };
export type Params = Record<string, string | number>;

/** English is bundled; the others arrive with their chunk (index.ts). */
const dictionaries: Partial<Record<Language, Dictionary>> = { en: en as Dictionary };

export function addDictionary(lang: Language, dict: Dictionary): void {
  dictionaries[lang] = dict;
}

export function hasDictionary(lang: Language): boolean {
  return dictionaries[lang] !== undefined;
}

/** Tests only: forget a language's words (English stays). */
export function removeDictionaryForTests(lang: Exclude<Language, 'en'>): void {
  delete dictionaries[lang];
}

function lookup(dict: Dictionary | undefined, key: string): string | undefined {
  let node: string | Dictionary | undefined = dict;
  for (const part of key.split('.')) {
    if (!node || typeof node !== 'object' || !Object.prototype.hasOwnProperty.call(node, part)) return undefined;
    node = node[part];
  }
  return typeof node === 'string' ? node : undefined;
}

const pluralRules = new Map<Language, Intl.PluralRules>();
function pluralCategory(lang: Language, count: number): string {
  let rules = pluralRules.get(lang);
  if (!rules) {
    rules = new Intl.PluralRules(PAGE_LANGUAGE[lang]);
    pluralRules.set(lang, rules);
  }
  return rules.select(count);
}

/** The string for `key` in one dictionary, a plural form first when `count` is a number. */
function find(lang: Language, key: string, count: number | undefined): string | undefined {
  const dict = dictionaries[lang];
  if (!dict) return undefined;
  if (count !== undefined) {
    const form = lookup(dict, `${key}_${pluralCategory(lang, count)}`) ?? lookup(dict, `${key}_other`);
    if (form !== undefined) return form;
  }
  return lookup(dict, key);
}

/**
 * Fill `{name}` placeholders in one pass, with a function replacer: a value is
 * never read again, so a note title holding "{count}" or "$&" stays exactly as
 * written. An unknown placeholder stays as it is.
 */
export function fill(template: string, params?: Params): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : whole);
}

/**
 * `key` in `lang`, falling back to English and then to the key itself.
 *
 * Returning the key for an unknown key is deliberate: it shows on screen as
 * "notes.somethingMissing", which a test (translationKeys.test.ts) keeps from
 * ever shipping, rather than a blank that nobody notices.
 */
export function translate(lang: Language, key: string, params?: Params): string {
  const count = typeof params?.count === 'number' ? params.count : undefined;
  const value = find(lang, key, count) ?? (lang === 'en' ? undefined : find('en', key, count));
  return value === undefined ? key : fill(value, params);
}
