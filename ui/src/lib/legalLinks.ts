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

/** The Privacy Policy, linked from Settings (About). */
export const PRIVACY_POLICY_URL = 'https://pingolin.com/privacy';

/**
 * The Privacy Policy's US notice at collection, linked from Settings straight
 * to its section: California's rules ask an app for that link in its settings
 * (CCPA regulations, 11 CCR 7012(f) and (g)). English until the website has
 * the translated pages.
 */
export const US_PRIVACY_NOTICE_URL = 'https://pingolin.com/privacy#us-privacy-notice';

/**
 * The legal notice (Impressum): the provider information section 5 of the German Digital Services
 * Act (DDG) asks of a service offered in Germany, in German with English beside it
 * (pingolin.com/legal-notice). One page for every reader: it has no translations.
 */
export const LEGAL_NOTICE_URL = 'https://pingolin.com/legal-notice';

/**
 * The regional information page (pingolin.com/regional): what each country's or region's own rules
 * ask us to publish where the app can reach it, such as Australia's online safety codes (RES s
 * 13(7)(b)) and India's Grievance Officer. Translated at /regional/<lang>, in the languages below;
 * any other is the English page.
 */
export const REGIONAL_URL = 'https://pingolin.com/regional';

/** The languages the regional page is translated into. */
export const REGIONAL_LANGUAGES: readonly string[] = ['de', 'es', 'fr', 'ja', 'ko', 'pt', 'zh'];

/** The regional page in `language`, or in English for a language it has no translation in. */
export function regionalInformationUrl(language: string): string {
  return REGIONAL_LANGUAGES.includes(language) ? `${REGIONAL_URL}/${language}` : REGIONAL_URL;
}
