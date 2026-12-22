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

/**
 * The read of the account's preferences goes out inside the Note apps too,
 * through the page's one door for API calls, with Pingolin-Language naming
 * the language the page shows: auth records from it the language the
 * person's apps show, for the mail it sends. Inside the
 * apps the answer is not followed; the app's language decides.
 */

const ACCOUNT = 'aaaaaaaa-0000-4000-8000-0000000000aa';
let device: { language?: unknown } | undefined;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  vi.resetModules();
  device = undefined;
  vi.stubGlobal('window', { get __pingolinDevice() { return device; }, addEventListener: () => {} });
  vi.stubGlobal('document', { documentElement: { lang: 'en' } });
  vi.stubGlobal('navigator', { languages: ['en-US'], language: 'en-US' });
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: true, data: { language: 'de', language_chosen: true } }), {
    status: 200, headers: { 'content-type': 'application/json' },
  }));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => vi.unstubAllGlobals());

/** The page's modules, fresh, with this tab's account confirmed. */
async function page() {
  const i18n = await import('./index');
  const account = await import('../account');
  const { apiRequest } = await import('../apiClient');
  const { readAccountLanguage } = await import('./accountLanguage');
  account.setTabAccount(ACCOUNT);
  return { i18n, account, apiRequest, readAccountLanguage };
}

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 5));
}

describe("the account's preferences, read for the language", () => {
  it('inside the apps: asked, with Pingolin-Language naming the language shown, and not followed', async () => {
    device = { language: 'fr-CA' };
    const { i18n, account, apiRequest, readAccountLanguage } = await page();
    await i18n.startLanguage();
    await until(() => i18n.language() === 'fr');
    await readAccountLanguage(apiRequest);
    const [url, init] = fetchMock.mock.calls.at(-1) as [string, RequestInit];
    expect(url).toBe('/api/v1/auth/preferences');
    const headers = new Headers(init.headers);
    expect(headers.get(account.LANGUAGE_HEADER)).toBe('fr');
    expect(headers.get(account.ACCOUNT_HEADER)).toBe(ACCOUNT);
    await new Promise((r) => setTimeout(r, 20));
    expect(i18n.language()).toBe('fr');
  });

  it('in a browser: asked the same way, and the account\'s choice followed', async () => {
    const { i18n, account, apiRequest, readAccountLanguage } = await page();
    await i18n.startLanguage();
    await readAccountLanguage(apiRequest);
    const [url, init] = fetchMock.mock.calls.at(-1) as [string, RequestInit];
    expect(url).toBe('/api/v1/auth/preferences');
    expect(new Headers(init.headers).get(account.LANGUAGE_HEADER)).toBe('en');
    await until(() => i18n.language() === 'de');
    expect(i18n.language()).toBe('de');
  });
});
