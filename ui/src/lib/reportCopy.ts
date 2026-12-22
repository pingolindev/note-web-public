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

/**
 * What the reader is told once a report is sent (components/SharedNotebooks.tsx).
 *
 * - A timeframe with the reference (Ofcom ICU D4.2: "provide the complainant
 *   with an indicative timeframe for deciding the complaint").
 * - Nothing that says Pingolin doesn't judge or can't act: support can end a
 *   share (the admin Reports page).
 * - The support line after every report, to everyone (Ofcom PCU F3.5): the
 *   form doesn't ask what kind of harm. Plain text and links, no logo. It is
 *   the child helpline for the device's region (components/HelplineLine,
 *   lib/helpline.ts), not a line here.
 *
 * The words are in the locale files (report.*), read when shown. The
 * reference is a marked part (lib/i18n/Marked), `<code>`.
 */
export const REPORT_COPY = {
  get received(): string { return t('report.received'); },
  /** "Your reference is <code>R-…</code>." */
  reference(reference: string): string { return t('report.reference', { reference }); },
  get next(): string { return t('report.next'); },
  get timeframe(): string { return t('report.timeframe'); },
};
