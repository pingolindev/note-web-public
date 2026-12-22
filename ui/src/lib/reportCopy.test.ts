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
import { REPORT_COPY } from './reportCopy';
import { plainText } from './i18n/markup';

/** Every line the reader is shown, the reference filled in. */
const lines = () => Object.values(REPORT_COPY).map((v) => (typeof v === 'function' ? v('R-ABC123') : v));

describe("a report's confirmation", () => {
  it('gives the timeframe and the reference, in these words', () => {
    expect(REPORT_COPY.timeframe).toBe('We aim to decide within 5 working days.');
    expect(plainText(REPORT_COPY.reference('R-ABC123'))).toBe('Your reference is R-ABC123.');
  });

  it("never says Pingolin doesn't judge or can't act", () => {
    for (const line of lines()) {
      expect(line).not.toMatch(/judge|can't read|cannot read|can't act|cannot act/i);
      expect(line).not.toContain('—');
    }
  });

  it('shows every line after every report, then the helpline for the region (helpline.test.ts)', () => {
    const src = readFileSync(join(__dirname, '..', 'components', 'ShareReport.tsx'), 'utf8');
    const done = src.slice(src.indexOf('<div class="share-report-done" role="status">'));
    const block = done.slice(0, done.indexOf('</div>'));
    for (const key of ['received', 'next', 'timeframe']) {
      expect(block).toContain(`{REPORT_COPY.${key}}`);
    }
    expect(block).toContain('<Marked words={REPORT_COPY.reference(ref())} tags={{ code: (s) => <code>{s}</code> }} />');
    expect(block).toContain('<HelplineLine />');
    expect(block).not.toMatch(/<img|<svg/);
    expect(src).not.toMatch(/don't judge its contents/);
  });
});
