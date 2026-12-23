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
import { readFileSync } from 'fs';
import { join } from 'path';
import { LEGAL_NOTICE_URL, PRIVACY_POLICY_URL, REGIONAL_URL, US_PRIVACY_NOTICE_URL, regionalInformationUrl } from './legalLinks';

describe('the legal links in Settings', () => {
  it('go to the Privacy Policy and straight to its US notice section', () => {
    expect(PRIVACY_POLICY_URL).toBe('https://pingolin.com/privacy');
    expect(US_PRIVACY_NOTICE_URL).toBe('https://pingolin.com/privacy#us-privacy-notice');
  });

  it('and to the legal notice (Impressum, DDG section 5), one page for every reader, after them', () => {
    expect(LEGAL_NOTICE_URL).toBe('https://pingolin.com/legal-notice');
    const panel = readFileSync(join(__dirname, '..', 'components', 'SettingsPanel.tsx'), 'utf8');
    const notice = panel.indexOf('href={US_PRIVACY_NOTICE_URL}');
    const legal = panel.indexOf('<a class="settings-about-link" href={LEGAL_NOTICE_URL} target="_blank" rel="noopener noreferrer">\n            {t(\'settings.legalNotice\')}');
    expect(notice).toBeGreaterThan(0);
    expect(legal).toBeGreaterThan(notice);
    const en = JSON.parse(readFileSync(join(__dirname, 'i18n', 'locales', 'en.json'), 'utf8'));
    const de = JSON.parse(readFileSync(join(__dirname, 'i18n', 'locales', 'de.json'), 'utf8'));
    expect(en.settings.legalNotice).toBe('Legal notice');
    expect(de.settings.legalNotice).toBe('Impressum');
  });
});

/**
 * Regional information (pingolin.com/regional): Australia's online safety codes ask it to be
 * reachable from the app (RES s 13(7)(b)), and India's Grievance Officer is on it. The words are
 * the ones in the heading of that page in each language.
 */
describe('the regional information link in Settings', () => {
  it('opens the page in the language shown, where the website has it, and the English page otherwise', () => {
    expect(REGIONAL_URL).toBe('https://pingolin.com/regional');
    for (const lang of ['de', 'es', 'fr', 'ja', 'ko', 'pt', 'zh']) {
      expect(regionalInformationUrl(lang)).toBe(`https://pingolin.com/regional/${lang}`);
    }
    // There is no /regional/en: English is /regional.
    for (const lang of ['en', 'it', '']) expect(regionalInformationUrl(lang)).toBe('https://pingolin.com/regional');
  });

  it('comes after the legal notice, in a new tab, in the language shown', () => {
    const panel = readFileSync(join(__dirname, '..', 'components', 'SettingsPanel.tsx'), 'utf8');
    const legal = panel.indexOf("{t('settings.legalNotice')}");
    const regional = panel.indexOf('<a class="settings-about-link" href={regionalInformationUrl(language())} target="_blank" rel="noopener noreferrer">\n            {t(\'settings.regionalInformation\')}');
    expect(legal).toBeGreaterThan(0);
    expect(regional).toBeGreaterThan(legal);
  });

  it("says the website's words in all eight languages", () => {
    const words: Record<string, string> = {
      en: 'Regional information', fr: 'Informations régionales', de: 'Regionale Informationen',
      es: 'Información regional', pt: 'Informações regionais', ja: '地域別情報', ko: '지역별 정보', zh: '地区信息',
    };
    for (const [lang, word] of Object.entries(words)) {
      const locale = JSON.parse(readFileSync(join(__dirname, 'i18n', 'locales', `${lang}.json`), 'utf8'));
      expect(locale.settings.regionalInformation, lang).toBe(word);
    }
  });
});
