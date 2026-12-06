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

describe("a report's confirmation", () => {
  it('gives the timeframe and the support line, in these words', () => {
    expect(REPORT_COPY.timeframe).toBe('We aim to decide within 5 working days.');
    expect(`${REPORT_COPY.support} ${REPORT_COPY.supportLink}.`).toBe(
      'Talk to someone you trust. In the UK, call Childline free on 0800 1111 or visit childline.org.uk.',
    );
    expect(REPORT_COPY.supportUrl).toBe('https://www.childline.org.uk');
  });

  it("never says Pingolin doesn't judge or can't act", () => {
    for (const line of Object.values(REPORT_COPY)) {
      expect(line).not.toMatch(/judge|can't read|cannot read|can't act|cannot act/i);
      expect(line).not.toContain('—');
    }
  });

  it('shows every line after every report, the support line as plain text and a link', () => {
    const src = readFileSync(join(__dirname, '..', 'components', 'SharedNotebooks.tsx'), 'utf8');
    const done = src.slice(src.indexOf('<div class="share-report-done" role="status">'));
    const block = done.slice(0, done.indexOf('</div>'));
    for (const key of ['received', 'reference', 'next', 'timeframe', 'support']) {
      expect(block).toContain(`{REPORT_COPY.${key}}`);
    }
    expect(block).toContain('<a href={REPORT_COPY.supportUrl} target="_blank" rel="noopener noreferrer">{REPORT_COPY.supportLink}</a>');
    expect(block).not.toMatch(/<img|<svg/);
    expect(src).not.toMatch(/don't judge its contents/);
  });
});
