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
import type { ApiResponse } from './apiClient';
import {
  FAMILY_COPY,
  aboutPagePath,
  approvedMinor,
  askAParent,
  awaitingParent,
  codeComplete,
  formatCode,
  googleScannerBarred,
  growUp,
  mayGrowUp,
  mayRegisterPush,
  minorOf,
  redeemCode,
  sameMinor,
  type Minor,
} from './family';

/** A stand-in for apiRequest: answers each call from `answers` in turn and records what was asked. */
function requests(answers: ApiResponse<unknown>[]) {
  const asked: { url: string; method: string; body: unknown }[] = [];
  const request = async <T,>(url: string, options: { method?: 'GET' | 'POST'; body?: unknown } = {}) => {
    asked.push({ url, method: options.method ?? 'GET', body: options.body });
    const answer = answers.shift();
    if (!answer) throw new Error(`unexpected request to ${url}`);
    return answer as ApiResponse<T>;
  };
  return { request, asked };
}

const ok = (data: unknown): ApiResponse<unknown> => ({ success: true, data });
const refused = (status: number, error: string, error_code?: string): ApiResponse<unknown> =>
  ({ success: false, status, error, error_code });

const approved: Minor = {
  age_group: '13_15', state: 'approved', approved_by: 'Sam', approved_at: '2026-11-27T10:00:00Z', pending_request: false,
};

describe('minor of /auth/me', () => {
  it('reads an adult as no minor, and a child as one', () => {
    expect(minorOf(undefined)).toBeNull();
    expect(minorOf(null)).toBeNull();
    expect(minorOf({ ...approved })).toEqual(approved);
  });

  it('never reads a malformed answer as approved', () => {
    const odd = minorOf({ age_group: 7, approved_by: 3 });
    expect(odd).toEqual({ age_group: '', state: '', approved_by: null, approved_at: null, pending_request: false });
    expect(awaitingParent(odd)).toBe(true);
    expect(awaitingParent(minorOf('approved'))).toBe(true);
    expect(awaitingParent(minorOf({ state: 'a_later_state' }))).toBe(true);
  });

  it('awaits a parent until approved, and only an approved one shows the approval', () => {
    expect(awaitingParent(null)).toBe(false);
    expect(awaitingParent({ ...approved, state: 'awaiting_parent' })).toBe(true);
    expect(awaitingParent(approved)).toBe(false);
    expect(approvedMinor(approved)).toBe(true);
    expect(approvedMinor({ ...approved, state: 'awaiting_parent' })).toBe(false);
    expect(approvedMinor(null)).toBe(false);
  });

  it("offers I'm 18 now from 16 on, and to an account a parent moved to 18", () => {
    expect(mayGrowUp({ ...approved, age_group: '16_17' })).toBe(true);
    expect(mayGrowUp({ ...approved, age_group: '18_plus' })).toBe(true);
    expect(mayGrowUp(approved)).toBe(false);
    expect(mayGrowUp({ ...approved, age_group: 'under_13' })).toBe(false);
    expect(mayGrowUp({ ...approved, age_group: '16_17', state: 'awaiting_parent' })).toBe(false);
  });

  it('compares answers field by field', () => {
    expect(sameMinor(null, undefined)).toBe(true);
    expect(sameMinor(approved, { ...approved })).toBe(true);
    expect(sameMinor(approved, { ...approved, pending_request: true })).toBe(false);
    expect(sameMinor(approved, null)).toBe(false);
  });
});

describe("Google's scanner and children under 16 (M-P9, GDPR Art 8)", () => {
  it('is barred for an account under 13 or 13 to 15, approved or not', () => {
    expect(googleScannerBarred({ ...approved, age_group: 'under_13' })).toBe(true);
    expect(googleScannerBarred({ ...approved, age_group: 'under_13', state: 'awaiting_parent' })).toBe(true);
    expect(googleScannerBarred(approved)).toBe(true);
    expect(googleScannerBarred({ ...approved, state: 'awaiting_parent' })).toBe(true);
    expect(googleScannerBarred(minorOf({ age_group: '13_15', state: 'approved' }))).toBe(true);
  });

  it('is barred for a child whose age group is missing or not one it knows', () => {
    expect(googleScannerBarred({ ...approved, age_group: '' })).toBe(true);
    expect(googleScannerBarred(minorOf({ state: 'approved' }))).toBe(true);
    expect(googleScannerBarred(minorOf({ age_group: 7, state: 'approved' }))).toBe(true);
    expect(googleScannerBarred({ ...approved, age_group: 'under_16' })).toBe(true);
    expect(googleScannerBarred({ ...approved, age_group: '16_17 ' })).toBe(true);
  });

  it('is not barred for an adult, or a child of 16 or older', () => {
    expect(googleScannerBarred(null)).toBe(false);
    expect(googleScannerBarred(undefined)).toBe(false);
    expect(googleScannerBarred(minorOf(null))).toBe(false);
    expect(googleScannerBarred({ ...approved, age_group: '16_17' })).toBe(false);
    expect(googleScannerBarred({ ...approved, age_group: '18_plus' })).toBe(false);
  });
});

describe('the account site pages', () => {
  it('maps each age group to its page, and nothing else to any', () => {
    expect(aboutPagePath('under_13')).toBe('/family/about/under-13');
    expect(aboutPagePath('13_15')).toBe('/family/about/13-15');
    expect(aboutPagePath('16_17')).toBe('/family/about/16-17');
    expect(aboutPagePath('18_plus')).toBeNull();
    expect(aboutPagePath('')).toBeNull();
  });
});

describe('the code', () => {
  it('shows what was typed as XXXXX-XXXXX, in any case and with or without the dash', () => {
    expect(formatCode('abcde fghij')).toBe('ABCDE-FGHIJ');
    expect(formatCode('ABCDE-FGHIJ')).toBe('ABCDE-FGHIJ');
    expect(formatCode('abcde-')).toBe('ABCDE');
    expect(formatCode('ab')).toBe('AB');
    expect(formatCode('abcdefghijk')).toBe('ABCDE-FGHIJ');
  });

  it('is complete at ten letters and digits', () => {
    expect(codeComplete('ABCDE-FGHI')).toBe(false);
    expect(codeComplete('abcde-fghij')).toBe(true);
    expect(codeComplete('a b c d e 1 2 3 4 5')).toBe(true);
  });
});

describe('Ask a parent', () => {
  it('sends the address to auth and says Sent.', async () => {
    const { request, asked } = requests([ok({})]);
    expect(await askAParent('  parent@example.test ', request)).toEqual({ ok: true, value: undefined });
    expect(asked).toEqual([{ url: '/api/v1/family/requests', method: 'POST', body: { parent_email: 'parent@example.test' } }]);
  });

  it("says auth's line for a refusal, and try again for anything else", async () => {
    const bad = requests([refused(400, "Enter your parent's email address.", 'parent_email_invalid')]);
    expect(await askAParent('x', bad.request)).toEqual({ ok: false, message: "Enter your parent's email address." });
    const down = requests([refused(502, 'Bad gateway')]);
    expect(await askAParent('a@b.test', down.request)).toEqual({ ok: false, message: FAMILY_COPY.tryAgain });
    const offline = requests([{ success: false, error: 'Network error' }]);
    expect(await askAParent('a@b.test', offline.request)).toEqual({ ok: false, message: FAMILY_COPY.tryAgain });
  });
});

describe('I have a code', () => {
  it("sends the code and takes auth's minor for the account", async () => {
    const { request, asked } = requests([ok({ minor: approved })]);
    expect(await redeemCode('abcde fghij', request)).toEqual({ ok: true, value: approved });
    expect(asked).toEqual([{ url: '/api/v1/family/redeem', method: 'POST', body: { code: 'ABCDE-FGHIJ' } }]);
  });

  it("says the code didn't work when auth says so", async () => {
    const { request } = requests([refused(400, "That code isn't valid.", 'code_invalid')]);
    expect(await redeemCode('ABCDE-FGHIJ', request)).toEqual({ ok: false, message: "That code didn't work." });
  });
});

describe("I'm 18 now", () => {
  it("sends auth's own Terms version, read just before", async () => {
    const { request, asked } = requests([ok({ termsVersion: '2026-11-01', legacySrpRetry: false }), ok({ minor: null })]);
    expect(await growUp(request)).toEqual({ ok: true, value: undefined });
    expect(asked).toEqual([
      { url: '/api/config', method: 'GET', body: undefined },
      { url: '/api/v1/family/grown-up', method: 'POST', body: { terms_version: '2026-11-01' } },
    ]);
  });

  it('asks nothing of auth without a Terms version, and passes on its refusal', async () => {
    const none = requests([ok({ legacySrpRetry: false })]);
    expect(await growUp(none.request)).toEqual({ ok: false, message: FAMILY_COPY.tryAgain });
    expect(none.asked).toHaveLength(1);
    const old = requests([ok({ termsVersion: '1.0' }), refused(409, 'The Terms have changed. Reload the page and try again.', 'terms_outdated')]);
    expect(await growUp(old.request)).toEqual({ ok: false, message: 'The Terms have changed. Reload the page and try again.' });
  });
});

describe('the words', () => {
  it('are the contract’s, word for word', () => {
    expect(FAMILY_COPY.awaitingTitle).toBe('A parent needs to approve this account');
    expect(FAMILY_COPY.askParent).toBe('Ask a parent');
    expect(FAMILY_COPY.sent).toBe('Sent.');
    expect(FAMILY_COPY.haveCode).toBe('I have a code');
    expect(FAMILY_COPY.codeInvalid).toBe("That code didn't work.");
    expect(FAMILY_COPY.aboutLocation).toBe('What happens to your location');
    expect(FAMILY_COPY.signOut).toBe('Sign out');
    expect(FAMILY_COPY.approvedBy('Sam')).toBe('Approved by Sam');
    expect(FAMILY_COPY.grownUp).toBe("I'm 18 now");
  });

  it('say nothing about keys and use no em dash', () => {
    for (const value of Object.values(FAMILY_COPY)) {
      const text = typeof value === 'function' ? value('Sam') : value;
      expect(text).not.toMatch(/\bkeys?\b/i);
      expect(text).not.toContain('—');
    }
  });
});

describe('push while waiting for a parent', () => {
  it('an adult and an approved child may register for push; a waiting child, or any state not known as approved, may not', () => {
    expect(mayRegisterPush(null)).toBe(true);
    expect(mayRegisterPush(undefined)).toBe(true);
    expect(mayRegisterPush(approved)).toBe(true);
    expect(mayRegisterPush({ ...approved, state: 'awaiting_parent' })).toBe(false);
    expect(mayRegisterPush(minorOf({ state: 'a_later_state' }))).toBe(false);
  });
});
