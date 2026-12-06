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
import { PRIVACY_POLICY_URL, US_PRIVACY_NOTICE_URL } from './legalLinks';

describe('the legal links in Settings', () => {
  it('go to the Privacy Policy and straight to its US notice section', () => {
    expect(PRIVACY_POLICY_URL).toBe('https://pingolin.com/privacy');
    expect(US_PRIVACY_NOTICE_URL).toBe('https://pingolin.com/privacy#us-privacy-notice');
  });
});
