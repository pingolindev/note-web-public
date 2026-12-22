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

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fr from './locales/fr.json';
import ja from './locales/ja.json';
import de from './locales/de.json';
import { followAccountLanguage, language, languageReady, localeTag, resetLanguageForTests, shellDecidesLanguage, startLanguage, t } from './index';
import { readAccountLanguage } from './accountLanguage';

/**
 * The page's language as it is chosen and shown: a language's words arrive
 * with its chunk, `<html lang>` follows, and the shell's language (inside the
 * apps), the account's and the browser's are read as language.ts says.
 */

type Listener = () => void;
let listeners: Record<string, Listener[]>;
let device: { language?: unknown; locale?: unknown } | undefined;
const doc = { documentElement: { lang: 'en' } };

beforeEach(() => {
  listeners = {};
  device = undefined;
  doc.documentElement.lang = 'en';
  resetLanguageForTests();
  vi.stubGlobal('window', {
    get __pingolinDevice() { return device; },
    addEventListener: (type: string, fn: Listener) => { (listeners[type] ??= []).push(fn); },
  });
  vi.stubGlobal('document', doc);
  vi.stubGlobal('navigator', { languages: ['en-US'], language: 'en-US' });
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetLanguageForTests();
});

/** Until the chosen language's chunk has arrived and is shown. */
async function shown(lang: string): Promise<void> {
  for (let i = 0; i < 200 && language() !== lang; i++) await new Promise((r) => setTimeout(r, 5));
  expect(language()).toBe(lang);
}

describe('the language shown', () => {
  it("is the shell's, from the first paint, with the page saying so", async () => {
    device = { language: 'fr-CA' };
    await startLanguage();
    await languageReady();
    expect(language()).toBe('fr');
    expect(t('common.cancel')).toBe(fr.common.cancel);
    expect(doc.documentElement.lang).toBe('fr');
    expect(localeTag()).toBe('fr-CA');
    expect(shellDecidesLanguage()).toBe(true);
  });

  it("switches when the shell says the app's language changed", async () => {
    device = { language: 'fr' };
    await startLanguage();
    device = { language: 'ja-JP' };
    for (const fn of listeners['pingolin-device-changed'] ?? []) fn();
    await shown('ja');
    expect(t('common.cancel')).toBe(ja.common.cancel);
    expect(doc.documentElement.lang).toBe('ja');
  });

  it("in a browser, follows the browser's languages until the account's choice is read", async () => {
    vi.stubGlobal('navigator', { languages: ['it-IT', 'de-AT'], language: 'it-IT' });
    await startLanguage();
    await shown('de');
    expect(localeTag()).toBe('de-AT');
    expect(shellDecidesLanguage()).toBe(false);
    followAccountLanguage({ language: 'fr', language_chosen: true });
    await shown('fr');
    expect(t('common.signOut')).toBe(fr.common.signOut);
    // English chosen on purpose is the account's English.
    followAccountLanguage({ language: 'en', language_chosen: true });
    await shown('en');
    // auth's default (no choice) leaves it to the browser: German again.
    followAccountLanguage({ language: 'en', language_chosen: false });
    await shown('de');
    expect(t('common.signOut')).toBe(de.common.signOut);
    // An auth from before the field: a plain 'en' is its default, not a choice.
    followAccountLanguage({ language: 'en' });
    await shown('de');
  });

  it("reads the shell's tag under either name, language or locale", async () => {
    device = { locale: 'ja-JP' };
    await startLanguage();
    await shown('ja');
    expect(shellDecidesLanguage()).toBe(true);
    device = { language: 'fr', locale: 'ja' };
    for (const fn of listeners['pingolin-device-changed'] ?? []) fn();
    await shown('fr');
  });

  it("reads the account's language everywhere, and follows it only outside the apps", async () => {
    const request = vi.fn(async (_url: string) => ({ success: true as const, data: { language: 'fr', language_chosen: true } }));
    const asked = request as unknown as Parameters<typeof readAccountLanguage>[0];
    // Inside the apps: asked (the read tells auth the language shown), not followed.
    device = { language: 'ja' };
    await startLanguage();
    await shown('ja');
    await readAccountLanguage(asked);
    expect(request).toHaveBeenCalledWith('/api/v1/auth/preferences');
    await new Promise((r) => setTimeout(r, 20));
    expect(language()).toBe('ja');
    // In a browser: asked and followed.
    device = undefined;
    for (const fn of listeners['pingolin-device-changed'] ?? []) fn();
    await readAccountLanguage(asked);
    expect(request).toHaveBeenCalledTimes(2);
    await shown('fr');
  });

  it('a Traditional Chinese browser gets the next language it reads, not Simplified', async () => {
    vi.stubGlobal('navigator', { languages: ['zh-TW', 'ja'], language: 'zh-TW' });
    await startLanguage();
    await shown('ja');
  });
});
