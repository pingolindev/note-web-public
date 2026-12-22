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

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  HELPLINE_LINES,
  deviceRegion,
  helplineFor,
  helplineHref,
  helplinePieces,
  helplineTemplate,
  helplineText,
  phoneLinksOpen,
  regionFromLanguages,
  type HelplineLink,
  type HelplineVariant,
} from './helpline';
import { resetLanguageForTests, type Language } from './i18n';
import { addDictionary, hasDictionary, removeDictionaryForTests, type Dictionary } from './i18n/translate';

/**
 * The table Track web, Track for Android and Track for iOS read too. Changing it is one change in all
 * four repos (the same bytes in each) and this pin with it.
 */
const TABLE_SHA256 = '2bceaf8a56b9b12ae7249af8db60a0485564503dfc741fc68285fc656c284ff2';

const tableBytes = readFileSync(join(__dirname, 'helplines.json'));
const table = JSON.parse(tableBytes.toString('utf8')) as {
  regions: Record<string, HelplineVariant[]>;
  default: HelplineVariant;
  checks: { region: string | null; language: string; line: string; name?: string; keyword?: string }[];
  webRegions: { languages: string[]; region: string | null }[];
};

const LANGUAGES: Language[] = ['en', 'fr', 'de', 'es', 'ja', 'ko', 'pt', 'zh'];
const added = new Set<Language>();

function show(lang: Language): void {
  if (!hasDictionary(lang)) {
    addDictionary(lang, JSON.parse(readFileSync(join(__dirname, 'i18n', 'locales', `${lang}.json`), 'utf8')) as Dictionary);
    added.add(lang);
  }
  resetLanguageForTests(lang);
}

afterEach(() => {
  resetLanguageForTests('en');
  for (const lang of added) if (lang !== 'en') removeDictionaryForTests(lang);
  added.clear();
  vi.unstubAllGlobals();
});

/** What the reader sees, the no-break spaces inside numbers read as spaces. */
const seen = (variant: HelplineVariant) => helplineText(variant).replace(/\u00a0/g, ' ');

const variants = (): HelplineVariant[] => [table.default, ...Object.values(table.regions).flat()];

describe('the helpline table', () => {
  it('is the shared table, byte for byte', () => {
    expect(createHash('sha256').update(tableBytes).digest('hex')).toBe(TABLE_SHA256);
  });

  it("answers the table's own checks: the region, then the language shown", () => {
    for (const check of table.checks) {
      const variant = helplineFor(check.region, check.language);
      const label = `${check.region} ${check.language}`;
      expect(variant.line, label).toBe(check.line);
      if (check.name) expect(variant.values.name, label).toBe(check.name);
      if (check.keyword) expect(variant.values.keyword, label).toBe(check.keyword);
    }
  });

  it('reads a region from browser languages as the table says', () => {
    for (const { languages, region } of table.webRegions) {
      expect(regionFromLanguages(languages), languages.join(',')).toBe(region);
    }
  });

  it('has words for every line it names, and names every line that has words', () => {
    const named = new Set(variants().map((v) => v.line));
    expect([...named].sort()).toEqual([...HELPLINE_LINES].sort());
  });

  it('keeps every number on one line and sends a text with the keyword the words show', () => {
    for (const variant of variants()) {
      for (const value of Object.values(variant.values)) {
        if (typeof value === 'string' || value.web) continue;
        expect(value.shown, value.shown).not.toMatch(/ /);
        expect(value.shown, value.shown).toMatch(/^[\d\u00a0-]+$/);
        // A number with no link (Korea's 1388) is shown as text; any link dials or texts digits only.
        if (value.tel !== undefined || value.sms !== undefined) expect(value.tel ?? value.sms, value.shown).toMatch(/^\d+$/);
      }
      const text = variant.values.text as HelplineLink | undefined;
      if (text?.body !== undefined) expect(text.body).toBe(variant.values.keyword);
    }
  });
});

describe('the line shown', () => {
  it('in English, in the words of helplines.md', () => {
    show('en');
    expect(seen(helplineFor('GB', 'en'))).toBe(
      'Talk to someone you trust. In the UK, call Childline free on 0800 1111 or visit childline.org.uk.',
    );
    expect(seen(helplineFor('CA', 'en'))).toBe(
      'Talk to someone you trust. In Canada, call Kids Help Phone free on 1-800-668-6868, or text CONNECT to 686868.',
    );
    expect(seen(helplineFor('US', 'en'))).toBe(
      'Talk to someone you trust. In the US, call or text 988, or call Childhelp on 1-800-422-4453.',
    );
    expect(seen(helplineFor('NZ', 'en'))).toBe(
      'Talk to someone you trust. In New Zealand, call Youthline free on 0800 376 633, or text 234.',
    );
    expect(seen(helplineFor('AU', 'en'))).toBe(
      'Talk to someone you trust. In Australia, call Kids Helpline free on 1800 55 1800.',
    );
    expect(seen(helplineFor('KR', 'en'))).toBe(
      'Talk to someone you trust. In Korea, call the youth helpline 1388 (from a mobile phone, your area code + 1388), or visit 1388.go.kr.',
    );
    for (const region of ['SG', 'BE', 'DE', 'ZZ', '', null]) {
      expect(seen(helplineFor(region, 'en')), String(region)).toBe(
        'Talk to someone you trust, or find a child helpline at childhelplineinternational.org/helplines. If you are in immediate danger, contact your local emergency services.',
      );
    }
  });

  it('in French in Canada, Jeunesse, J\'écoute and PARLER; the default for French', () => {
    show('fr');
    expect(helplineText(helplineFor('CA', 'fr'))).toBe(
      "Parlez à une personne de confiance. Au Canada, appelez gratuitement Jeunesse, J'écoute au 1\u00a0800\u00a0668-6868, ou textez PARLER au 686868.",
    );
    expect(seen(helplineFor('BE', 'fr'))).toBe(
      "Parlez à une personne de confiance, ou trouvez une ligne d'aide pour les enfants sur childhelplineinternational.org/helplines. Si vous êtes en danger immédiat, contactez les services d'urgence locaux.",
    );
    // The UK number takes a no-break space too.
    expect(helplineText(helplineFor('GB', 'fr'))).toContain('Childline au 0800\u00a01111');
  });

  it('in Spanish in the US, 988 with its Spanish option and AYUDA (us_es)', () => {
    show('es');
    expect(seen(helplineFor('US', 'es'))).toBe(
      'Habla con alguien de confianza. En Estados Unidos, llama al 988 y marca 2 para español, envía AYUDA por mensaje de texto al 988 o llama a Childhelp al 1-800-422-4453.',
    );
    const links = helplinePieces(helplineFor('US', 'es'), true).filter((p) => p.href).map((p) => p.href);
    expect(links).toEqual(['tel:988', 'sms:988?&body=AYUDA', 'tel:18004224453']);
    // Its English is the key's source, never shown on an English page: an English page in the US shows `us`.
    show('en');
    expect(helplineFor('US', 'en').line).toBe('us');
    expect(seen({ ...helplineFor('US', 'es') })).toBe(
      'Talk to someone you trust. In the US, call 988 and press 2 for Spanish, text AYUDA to 988, or call Childhelp on 1-800-422-4453.',
    );
  });

  it('in Korean in Korea, 1388 as text (a mobile needs the area code) and the site as a link', () => {
    show('ko');
    expect(seen(helplineFor('KR', 'ko'))).toBe(
      '믿을 수 있는 사람과 이야기하세요. 한국에서는 청소년상담 1388(휴대전화는 지역번호+1388)에 전화하거나 1388.go.kr을 방문하세요.',
    );
    const pieces = helplinePieces(helplineFor('KR', 'ko'), true);
    expect(pieces.filter((p) => p.href)).toEqual([{ text: '1388.go.kr', href: 'https://www.1388.go.kr' }]);
    expect(pieces.filter((p) => p.text === '1388')).toEqual([{ text: '1388' }, { text: '1388' }]);
  });

  it('in Japanese in Japan, the line helplines.md gives', () => {
    show('ja');
    expect(seen(helplineFor('JP', 'ja'))).toBe(
      '信頼できる人に話してください。24時間子供SOSダイヤル（通話無料）0120-0-78310 に電話できます。',
    );
  });

  it("ends the default line, in every language, with the apps' own sentence for immediate danger", () => {
    // Track for Android's sos_reach_explanation, last sentence, in each language.
    const danger: Record<Language, string> = {
      en: 'If you are in immediate danger, contact your local emergency services.',
      fr: "Si vous êtes en danger immédiat, contactez les services d'urgence locaux.",
      de: 'Wenn du in unmittelbarer Gefahr bist, wende dich an den örtlichen Notruf.',
      es: 'Si estás en peligro inmediato, contacta con los servicios de emergencia de tu zona.',
      ja: '差し迫った危険がある場合は、地域の緊急通報サービスに連絡してください。',
      ko: '당장 위험한 상황이라면 현지 긴급 서비스에 연락하세요.',
      pt: 'Se você estiver em perigo imediato, entre em contato com os serviços de emergência locais.',
      zh: '如果你正面临迫在眉睫的危险，请联系当地的紧急服务。',
    };
    for (const lang of LANGUAGES) {
      show(lang);
      const line = seen(table.default);
      expect(line.endsWith(danger[lang]), lang).toBe(true);
      expect(line, lang).not.toMatch(/\d/); // names no number, so it is wrong nowhere
    }
  });

  it('fills every value, in every language, and uses every value the line has', () => {
    for (const lang of LANGUAGES) {
      show(lang);
      for (const variant of variants()) {
        const words = helplineTemplate(variant);
        const label = `${lang} ${variant.line} ${String(variant.values.name ?? '')}`;
        const used = new Set([...words.matchAll(/\{(\w+)\}/g)].map((m) => m[1]));
        expect([...used].sort(), label).toEqual(Object.keys(variant.values).sort());
        expect(helplineText(variant), label).not.toMatch(/[{}<>]/);
        expect(words, label).not.toContain('—');
      }
    }
  });
});

describe('the links', () => {
  it('call, text with the keyword, and open the site', () => {
    show('en');
    const canada = helplinePieces(helplineFor('CA', 'en'), true).filter((p) => p.href);
    expect(canada).toEqual([
      { text: '1-800-668-6868', href: 'tel:18006686868', number: true },
      { text: '686868', href: 'sms:686868?&body=CONNECT', number: true },
    ]);
    const uk = helplinePieces(helplineFor('GB', 'en'), true).filter((p) => p.href);
    expect(uk).toEqual([
      { text: '0800\u00a01111', href: 'tel:08001111', number: true },
      { text: 'childline.org.uk', href: 'https://www.childline.org.uk' },
    ]);
    expect(helplinePieces(helplineFor('US', 'en'), true).filter((p) => p.href).map((p) => p.href)).toEqual([
      'tel:988',
      'tel:18004224453',
    ]);
    expect(helplinePieces(helplineFor('NZ', 'en'), true).filter((p) => p.href).map((p) => p.href)).toEqual([
      'tel:0800376633',
      'sms:234',
    ]);
    expect(helplineHref({ shown: 'x', sms: '686868', body: 'PARLER' })).toBe('sms:686868?&body=PARLER');
    expect(helplinePieces(table.default, true).filter((p) => p.href)).toEqual([
      { text: 'childhelplineinternational.org/helplines', href: 'https://childhelplineinternational.org/helplines/' },
    ]);
  });

  it('shows numbers as text where a tap could not open them, the address still a link', () => {
    show('en');
    const pieces = helplinePieces(helplineFor('GB', 'en'), false);
    expect(pieces.filter((p) => p.number)).toEqual([{ text: '0800\u00a01111', number: true }]);
    expect(pieces.filter((p) => p.href).map((p) => p.href)).toEqual(['https://www.childline.org.uk']);
  });

  it('opens numbers in a browser, and inside the apps only once the app says it opens them', () => {
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 Chrome/131', languages: ['en-GB'] });
    expect(phoneLinksOpen()).toBe(true);
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 Chrome/131 PingolinNativeShell', languages: ['en-GB'] });
    expect(phoneLinksOpen()).toBe(false);
    vi.stubGlobal('__pingolinDevice', { platform: 'android', phoneLinks: true });
    expect(phoneLinksOpen()).toBe(true);
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (iPhone) AppleWebKit/605.1.15', languages: ['en-GB'] });
    vi.stubGlobal('window', globalThis);
    vi.stubGlobal('__pingolinDevice', { platform: 'ios' });
    expect(phoneLinksOpen()).toBe(false);
    vi.stubGlobal('__pingolinDevice', { platform: 'ios', phoneLinks: true });
    expect(phoneLinksOpen()).toBe(true);
  });
});

describe('the region', () => {
  it("is the app's when the app gives one, else the browser languages'", () => {
    vi.stubGlobal('navigator', { userAgent: 'x', languages: ['en-US', 'en'], language: 'en-US' });
    expect(deviceRegion()).toBe('US');
    vi.stubGlobal('__pingolinDevice', { region: 'ca' });
    expect(deviceRegion()).toBe('CA');
    vi.stubGlobal('__pingolinDevice', { region: '' });
    expect(deviceRegion()).toBe('US');
    vi.stubGlobal('__pingolinDevice', { language: 'fr' });
    expect(deviceRegion()).toBe('US');
    vi.stubGlobal('navigator', { userAgent: 'x', languages: ['fr'], language: 'fr' });
    expect(deviceRegion()).toBe(null);
    vi.stubGlobal('navigator', { userAgent: 'x', languages: [], language: 'ja-JP' });
    expect(deviceRegion()).toBe('JP');
  });

  it('is never kept or sent: nothing here stores or fetches', () => {
    const src = readFileSync(join(__dirname, 'helpline.ts'), 'utf8');
    expect(src).not.toMatch(/localStorage|sessionStorage|indexedDB|fetch\(|XMLHttpRequest|sendBeacon|geolocation/);
  });
});

describe('the drawing', () => {
  it('draws numbers as tel:/sms: links on one line and the address as an outside link, no logo', () => {
    const src = readFileSync(join(__dirname, '..', 'components', 'HelplineLine.tsx'), 'utf8');
    expect(src).toContain('<a class="helpline-number" href={piece.href}>{piece.text}</a>');
    expect(src).toContain('<a href={piece.href} target="_blank" rel="noopener noreferrer">{piece.text}</a>');
    expect(src).toContain('<span class="helpline-number">{piece.text}</span>');
    expect(src).not.toMatch(/<img|<svg/);
    const css = readFileSync(join(__dirname, '..', 'index.css'), 'utf8');
    expect(css).toContain('.share-report-done .helpline-number { white-space: nowrap; }');
  });
});
