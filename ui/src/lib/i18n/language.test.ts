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

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LANGUAGES, PAGE_LANGUAGE, accountChoice, chooseLanguage, chosenTag, formattingTag, matchLanguage } from './language';

/**
 * The shells' half of the rule (the language the app shows, as
 * `__pingolinDevice.language`) is shared with the Note Android and iOS
 * apps: shellLanguage.vectors.json lists what the page makes of each tag a
 * shell may send, and both apps can test their own side against it.
 */
const vectors = JSON.parse(readFileSync(join(__dirname, 'shellLanguage.vectors.json'), 'utf8')) as {
  cases: { shell: unknown; page: string }[];
};

describe('matchLanguage', () => {
  it('reads a tag in any case and with _ or -', () => {
    expect(matchLanguage('fr-CA')).toBe('fr');
    expect(matchLanguage('FR_ca')).toBe('fr');
    expect(matchLanguage('pt-BR')).toBe('pt');
    expect(matchLanguage('pt-PT')).toBe('pt');
    expect(matchLanguage('de')).toBe('de');
    expect(matchLanguage(' ja-JP ')).toBe('ja');
    expect(matchLanguage('ko-KR')).toBe('ko');
    expect(matchLanguage('en-GB')).toBe('en');
  });

  it('takes Simplified Chinese only', () => {
    for (const tag of ['zh', 'zh-Hans', 'zh-CN', 'zh-SG', 'zh-Hans-CN', 'zh_CN']) expect(matchLanguage(tag), tag).toBe('zh');
    for (const tag of ['zh-Hant', 'zh-TW', 'zh-HK', 'zh-MO', 'zh-Hant-TW', 'zh_TW']) expect(matchLanguage(tag), tag).toBeNull();
  });

  it('is null for a language the page does not have, and for anything that is not a tag', () => {
    for (const tag of ['it', 'nl-NL', 'english', '', '-', undefined, null, 7, {}]) expect(matchLanguage(tag)).toBeNull();
  });
});

describe('chooseLanguage', () => {
  it("inside the apps the shell's language decides, even over the account's", () => {
    expect(chooseLanguage({ shell: 'fr-CA', account: 'de', browser: ['ja'] })).toBe('fr');
    expect(chooseLanguage({ shell: 'en', account: 'de', browser: ['ja'] })).toBe('en');
  });

  it("a shell language the page lacks is English, as the app's own screens are", () => {
    expect(chooseLanguage({ shell: 'it-IT', account: 'de', browser: ['ja'] })).toBe('en');
    expect(chooseLanguage({ shell: 'zh-Hant-TW', browser: ['zh-CN'] })).toBe('en');
  });

  it("a shell that sends none (older apps, or a browser) leaves it to the account's language, then the browser's", () => {
    expect(chooseLanguage({ account: 'de', browser: ['fr-CA'] })).toBe('de');
    expect(chooseLanguage({ shell: undefined, account: 'es', browser: [] })).toBe('es');
    expect(chooseLanguage({ shell: null, account: 'ko', browser: ['fr'] })).toBe('ko');
  });

  it("the account's choice decides, English included; none chosen leaves it to the browser", () => {
    expect(chooseLanguage({ account: 'en', browser: ['fr-CA', 'en-CA'] })).toBe('en');
    expect(chooseLanguage({ account: null, browser: ['fr-CA', 'en-CA'] })).toBe('fr');
    expect(chooseLanguage({ account: undefined, browser: ['en-US', 'fr'] })).toBe('en');
  });

  it("takes the browser's first language the page has", () => {
    expect(chooseLanguage({ browser: ['it-IT', 'zh-TW', 'pt-BR', 'fr'] })).toBe('pt');
    expect(chooseLanguage({ browser: ['zh-Hant-HK', 'zh-Hans'] })).toBe('zh');
  });

  it('is English when nothing matches, or nothing is known', () => {
    expect(chooseLanguage({ browser: ['it', 'nl'] })).toBe('en');
    expect(chooseLanguage({ account: 'xx' })).toBe('en');
    expect(chooseLanguage({})).toBe('en');
  });

  it('follows the shell vectors the apps test against', () => {
    expect(vectors.cases.length).toBeGreaterThan(10);
    for (const c of vectors.cases) {
      expect(chooseLanguage({ shell: c.shell, account: 'de', browser: ['ja'] }), JSON.stringify(c.shell)).toBe(c.page);
    }
  });
});

describe("the account's choice, from auth's preferences (as Track web reads it)", () => {
  it('language_chosen true decides, English included', () => {
    expect(accountChoice({ language: 'en', language_chosen: true })).toBe('en');
    expect(accountChoice({ language: 'fr', language_chosen: true })).toBe('fr');
  });

  it('language_chosen false is no choice, whatever the language says', () => {
    expect(accountChoice({ language: 'fr', language_chosen: false })).toBeNull();
    expect(accountChoice({ language: 'en', language_chosen: false })).toBeNull();
  });

  it("without the field (an older auth), a plain 'en' is auth's default, not a choice", () => {
    expect(accountChoice({ language: 'en' })).toBeNull();
    expect(accountChoice({ language: 'de' })).toBe('de');
  });

  it('a language the page lacks, or no answer, is no choice', () => {
    expect(accountChoice({ language: 'it', language_chosen: true })).toBeNull();
    expect(accountChoice({ language: null, language_chosen: true })).toBeNull();
    expect(accountChoice(null)).toBeNull();
    expect(accountChoice('fr')).toBeNull();
  });
});

describe('the tag dates and numbers are written in', () => {
  it("is the tag that chose the language, when it names a region", () => {
    expect(formattingTag('fr', chosenTag('fr', { shell: 'fr-CA' }))).toBe('fr-CA');
    expect(formattingTag('pt', chosenTag('pt', { browser: ['it', 'pt-PT'] }))).toBe('pt-PT');
    expect(formattingTag('en', chosenTag('en', { browser: ['en-GB'] }))).toBe('en-GB');
    expect(formattingTag('fr', chosenTag('fr', { shell: 'fr_CA' }))).toBe('fr-CA');
  });

  it("is the page's own tag otherwise, never another language's", () => {
    expect(formattingTag('en', chosenTag('en', { shell: 'it-IT' }))).toBe('en');
    expect(formattingTag('de', chosenTag('de', { account: 'de', browser: ['fr'] }))).toBe('de');
    // The account names no region; the browser's tag for the same language gives one.
    expect(formattingTag('de', chosenTag('de', { account: 'de', browser: ['de-AT'] }))).toBe('de-AT');
    expect(formattingTag('zh', undefined)).toBe('zh-Hans');
    expect(formattingTag('fr', 'de-DE')).toBe('fr');
  });

  it('names a tag for every language', () => {
    for (const lang of LANGUAGES) expect(Intl.getCanonicalLocales(PAGE_LANGUAGE[lang])).toEqual([PAGE_LANGUAGE[lang]]);
  });
});
