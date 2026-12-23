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

/**
 * Parent-approved accounts: an account for someone under 18 waits for a parent's
 * approval, and until then the app shows one screen instead of the notes
 * (components/AwaitingParent.tsx). Once approved, Settings says who approved it.
 *
 * Everything here talks to auth (the same origin proxies `/api/v1/family` and
 * `/api/config` to it, as it does `/api/v1/auth`): `minor` of /auth/me, "Ask a
 * parent", the code a parent hands over in person, and "I'm 18 now".
 */

import { t } from './i18n';
import { apiRequest, type ApiResponse } from './apiClient';

/** `minor` of /auth/me: null for an adult. */
export interface Minor {
  /** `under_13`, `13_15`, `16_17` (or `18_plus` on its way out). */
  age_group: string;
  /** `awaiting_parent` or `approved`; anything else is treated as not approved. */
  state: string;
  /** Who approved it, as auth names them (a display name or an address). */
  approved_by: string | null;
  approved_at: string | null;
  /** Whether a request to a parent is open. */
  pending_request: boolean;
}

/**
 * `minor` of an /auth/me answer. Absent or null is an adult (and an auth from
 * before parent approvals). Anything else is a child's account, read strictly:
 * a field that isn't what it should be never makes an account count as approved.
 */
export function minorOf(raw: unknown): Minor | null {
  if (raw === undefined || raw === null) return null;
  const m = (typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    age_group: typeof m.age_group === 'string' ? m.age_group : '',
    state: typeof m.state === 'string' ? m.state : '',
    approved_by: typeof m.approved_by === 'string' ? m.approved_by : null,
    approved_at: typeof m.approved_at === 'string' ? m.approved_at : null,
    pending_request: m.pending_request === true,
  };
}

/** A child's account no parent has approved yet: the app shows the awaiting screen. */
export function awaitingParent(minor: Minor | null | undefined): boolean {
  return !!minor && minor.state !== 'approved';
}

/** A child's account a parent approved: Settings says by whom. */
export function approvedMinor(minor: Minor | null | undefined): minor is Minor {
  return !!minor && minor.state === 'approved';
}

/**
 * Google's document scanner, in the Android app's Google Play build,
 * is not offered to a Child Account under 16. It sends Google device
 * identifiers on consent alone: under 13 that needs a parent (COPPA
 * 312.5(a)(2)), and so does under 16 in the EEA (GDPR Art 8(1)), so it
 * is blocked under 16, one rule everywhere. Only the two groups from
 * 16 on may have it: a child's account whose age group is missing or
 * unknown is barred too; an adult's (no minor) never is. The iPhone
 * app's scanner is Apple's, on the phone, and stays for everyone.
 */
export function googleScannerBarred(minor: Minor | null | undefined): boolean {
  return !!minor && minor.age_group !== '16_17' && minor.age_group !== '18_plus';
}

/** The id of the Android app's Settings row for Google's scanner (WebAppDeviceState). */
export const SCANNER_ROW = 'scanner';

/** Whether two answers say the same, so an unchanged re-check changes nothing. */
export function sameMinor(a: Minor | null | undefined, b: Minor | null | undefined): boolean {
  if (!a || !b) return !a && !b;
  return a.age_group === b.age_group && a.state === b.state && a.approved_by === b.approved_by
    && a.approved_at === b.approved_at && a.pending_request === b.pending_request;
}

/**
 * The account site's "What happens to your location" page for an age
 * group, or null for a group that has none.
 */
export function aboutPagePath(ageGroup: string): string | null {
  switch (ageGroup) {
    case 'under_13': return '/family/about/under-13';
    case '13_15': return '/family/about/13-15';
    case '16_17': return '/family/about/16-17';
    default: return null;
  }
}

/**
 * "I'm 18 now" is offered from 16 or 17 on, and to an account a parent moved to
 * 18 or older (auth refuses it for anyone younger: `may_grow_up`).
 */
export function mayGrowUp(minor: Minor | null | undefined): boolean {
  return approvedMinor(minor) && (minor.age_group === '16_17' || minor.age_group === '18_plus');
}

const CODE_LENGTH = 10;

/** The letters and digits of a typed code, upper case, at most ten. */
function codeCharacters(typed: string): string {
  return typed.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, CODE_LENGTH);
}

/** A typed code as it is shown: XXXXX-XXXXX, whatever case or dashes it was typed with. */
export function formatCode(typed: string): string {
  const c = codeCharacters(typed);
  return c.length > 5 ? `${c.slice(0, 5)}-${c.slice(5)}` : c;
}

/** Whether a typed code has all ten characters (auth decides whether it is right). */
export function codeComplete(typed: string): boolean {
  return codeCharacters(typed).length === CODE_LENGTH;
}

/**
 * The words for parent-approved accounts, in one place, in the language
 * shown (lib/i18n): getters, so each read words it now and a switch of
 * language reaches them.
 */
export const FAMILY_COPY = {
  get awaitingTitle() { return t('family.awaitingTitle'); },
  get askParent() { return t('family.askParent'); },
  get email() { return t('family.email'); },
  get send() { return t('family.send'); },
  get sent() { return t('family.sent'); },
  get haveCode() { return t('family.haveCode'); },
  get code() { return t('family.code'); },
  get useCode() { return t('common.continue'); },
  get codeInvalid() { return t('family.codeInvalid'); },
  get aboutLocation() { return t('family.aboutLocation'); },
  get signOut() { return t('common.signOut'); },
  approvedBy: (name: string) => t('family.approvedBy', { name }),
  get grownUp() { return t('family.grownUp'); },
  get grownUpDetail() { return t('family.grownUpDetail'); },
  get grownUpConfirm() { return t('family.grownUpConfirm'); },
  get terms() { return t('family.terms'); },
  get tryAgain() { return t('family.tryAgain'); },
  get saveNotes() { return t('family.saveNotes'); },
};

/**
 * Whether this page may register for push. A push token is a persistent
 * identifier, and none is collected from a child before a parent approves:
 * not while the account waits for a parent (note-backend refuses it too).
 */
export function mayRegisterPush(minor: Minor | null | undefined): boolean {
  return !awaitingParent(minor);
}

/** note-backend's answer to a write from an account waiting for a parent (403). */
export const PARENT_APPROVAL_NEEDED = 'parent_approval_needed';

/**
 * A write note-backend refused because the account waits for a parent: the
 * refusal lasts only until a parent approves, so what was written is kept,
 * queued as for a write that got no answer, and "Save my notes" saves it.
 */
export function awaitingParentRefusal(result: { success: boolean; status?: number; error_code?: string }): boolean {
  return !result.success && result.status === 403 && result.error_code === PARENT_APPROVAL_NEEDED;
}

type Request = <T>(url: string, options?: { method?: 'GET' | 'POST'; body?: unknown }) => Promise<ApiResponse<T>>;

export type FamilyResult<T = undefined> = { ok: true; value: T } | { ok: false; message: string };

/** What to say for a refusal: auth's own one-line message for a 4xx, else try again. */
function refusalMessage(result: ApiResponse<unknown>): string {
  if (result.success) return '';
  const status = result.status ?? 0;
  return status >= 400 && status < 500 && result.error ? result.error : FAMILY_COPY.tryAgain;
}

/** "Ask a parent": auth emails that address. It answers the same whether or not the address has an account. */
export async function askAParent(email: string, request: Request = apiRequest): Promise<FamilyResult> {
  const result = await request<unknown>('/api/v1/family/requests', {
    method: 'POST',
    body: { parent_email: email.trim() },
  });
  return result.success ? { ok: true, value: undefined } : { ok: false, message: refusalMessage(result) };
}

/** The code a parent handed over. Right: the account is approved, and this is its `minor` now. */
export async function redeemCode(code: string, request: Request = apiRequest): Promise<FamilyResult<Minor | null>> {
  const result = await request<{ minor?: unknown }>('/api/v1/family/redeem', {
    method: 'POST',
    body: { code: formatCode(code) },
  });
  if (result.success) return { ok: true, value: minorOf(result.data?.minor) };
  if (result.error_code === 'code_invalid') return { ok: false, message: FAMILY_COPY.codeInvalid };
  return { ok: false, message: refusalMessage(result) };
}

/**
 * "I'm 18 now": the person accepts the Terms themselves and the approval ends.
 * The Terms version is auth's own (`termsVersion` of its public config, read
 * just before), because auth refuses any other as outdated.
 */
export async function growUp(request: Request = apiRequest): Promise<FamilyResult> {
  const config = await request<{ termsVersion?: unknown }>('/api/config');
  const termsVersion = config.success ? config.data?.termsVersion : undefined;
  if (typeof termsVersion !== 'string' || !termsVersion) return { ok: false, message: FAMILY_COPY.tryAgain };
  const result = await request<{ minor?: unknown }>('/api/v1/family/grown-up', {
    method: 'POST',
    body: { terms_version: termsVersion },
  });
  return result.success ? { ok: true, value: undefined } : { ok: false, message: refusalMessage(result) };
}
