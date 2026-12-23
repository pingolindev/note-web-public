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
 * Post-quantum writers: whether this page seals share content keys to recipients' X-Wing keys
 * beside the classical sealed boxes, and the fields it adds. On everywhere (the sites and the
 * app shells); localStorage `pq-seal-writers` set to 'false' turns them off in this browser,
 * except for a recipient held to seals: that share is sealed whatever the switch says.
 */
import { apiRequest } from './apiClient';
import { sealShareKey } from './keyOps';
import { contactHeldToSeals, ensureMlDsa, ownHeldToPairs } from './crypto';

const LOCAL_SWITCH = 'pq-seal-writers';

export function pqSealWritersEnabled(): boolean {
  try {
    if (globalThis.localStorage?.getItem(LOCAL_SWITCH) === 'false') return false;
  } catch {
    // No storage (a worker, private mode).
  }
  return true;
}

/**
 * Seals alone: a share goes as the seal alone, with no classical box, to an account every
 * active Note session of which reads such a share (readiness bit 16), where seals are written.
 * localStorage `pq-seal-alone-writers` = 'false' keeps both.
 */
export const READS_SHARE_SEAL_ALONE = 16;

/** Readiness bit 32: every signature this page sends
 *  carries its ML-DSA half. */
export const WRITES_PAIRS = 32;

/**
 * The readiness a browser tab that holds the account root reports for its session (stores/auth):
 * 1 the root | 2 vault key v2 | 16 a share's seal alone, and 32 where this page writes seals: a
 * share's seal is its only signature that takes an ML-DSA half, and pqSealFieldsFor loads the
 * ML-DSA code before it seals, so each goes with its half.
 */
export function pqReadsToReport(): number {
  return 1 | 2 | READS_SHARE_SEAL_ALONE | (pqSealWritersEnabled() ? WRITES_PAIRS : 0);
}

export function pqSealAloneWritersEnabled(): boolean {
  try {
    if (globalThis.localStorage?.getItem('pq-seal-alone-writers') === 'false') return false;
  } catch {
    // No storage.
  }
  return pqSealWritersEnabled();
}

/** What the directory lists for an address: its account and X-Wing key with its signature, and its Note readiness. */
export interface ListedKem {
  userId: string | null;
  kemPublicKey: string | null;
  kemKeySignature: string | null;
  pqReads?: number | null;
  /** The directory says the account has made its post-quantum-only statement for Note.
   *  Unverified, and enough to be stricter. */
  pqOnly?: boolean;
  /** The directory says a classical copy for them would be refused from this account (the
   *  switch holds both ends: their statement, or this account's own). Read the same way. */
  noClassicalCopy?: boolean;
}

const LOOKUP_TTL_MS = 10 * 60 * 1000;
const listed = new Map<string, { at: number; value: ListedKem | null }>();

/**
 * The address's listed X-Wing key, looked up once in ten minutes; null when there is none to be
 * had. `fresh`: asked again whatever was looked up before. An account held to pairs asks so:
 * what the directory says would be refused from it changes the moment its statement is stored,
 * and a row from before would send a classical copy the server no longer takes.
 */
async function lookUp(email: string, fresh = false): Promise<ListedKem | null> {
  const key = email.trim().toLowerCase();
  const kept = listed.get(key);
  if (!fresh && kept && Date.now() - kept.at < LOOKUP_TTL_MS) return kept.value;
  const r = await apiRequest<{
    users: {
      email: string; user_id: string | null; kem_public_key?: string | null; kem_key_signature?: string | null; pq_reads?: number | null;
      pq_only?: boolean;
      no_classical_copy?: boolean;
    }[];
  }>('/api/v1/users/public-keys', { method: 'POST', body: { emails: [key] } });
  if (!r.success) return null;
  const u = (r.data.users ?? []).find((x) => x.email?.toLowerCase() === key);
  const value = u
    ? {
      userId: u.user_id, kemPublicKey: u.kem_public_key ?? null, kemKeySignature: u.kem_key_signature ?? null, pqReads: u.pq_reads ?? null,
      pqOnly: u.pq_only === true,
      noClassicalCopy: u.no_classical_copy === true,
    }
    : null;
  listed.set(key, { at: Date.now(), value });
  return value;
}

/** One share's seal fields, and how its copy goes. */
export interface ShareSealFields {
  pq_wrapped_key?: string;
  pq_wrap_signature?: string;
  pq_wrap_signature_mldsa?: string;
  /** The share goes as the seal alone: the caller leaves the classical box out. */
  alone?: boolean;
  /**
   * NO copy may go: the recipient is held to seals and no seal could be made. The caller sends
   * neither the box nor a seal: a share is not made, and a re-key stops before anything is sent.
   */
  none?: boolean;
}

/** Whether a copy may go at all, and how, by the writers' rule. Pure. */
export function ruledShareSeal(
  sealed: { pqWrappedKeyB64: string; pqWrapSignatureHex: string; pqWrapSignatureMldsaHex?: string } | null,
  ends: { alone: boolean; recipientHeld: boolean; senderHeld: boolean },
): ShareSealFields {
  // From an account held to pairs a seal goes only signed by both halves: one with its Ed25519
  // half alone is left out, as if it could not be made.
  const whole = !!sealed && (!ends.senderHeld || !!sealed.pqWrapSignatureMldsaHex);
  if (!whole || !sealed) return ends.recipientHeld ? { none: true } : {};
  return {
    pq_wrapped_key: sealed.pqWrappedKeyB64,
    pq_wrap_signature: sealed.pqWrapSignatureHex,
    ...(sealed.pqWrapSignatureMldsaHex ? { pq_wrap_signature_mldsa: sealed.pqWrapSignatureMldsaHex } : {}),
    ...(ends.recipientHeld || ends.alone ? { alone: true } : {}),
  };
}

/**
 * The seal fields for one share request (`pq_wrapped_key`, `pq_wrap_signature`), or none: when
 * writers are off, the recipient has no account or listed key, the listing names another
 * account than the one the classical box is for, or keyOps.sealShareKey declines. `known`:
 * what a lookup the caller already made listed (a re-key looks every holder up). `alone`: the
 * share goes as the seal alone: the caller leaves the classical box out.
 *
 * The writers' rule: to a recipient held to seals (their statement is kept here, the store
 * cannot say, or the directory just said `pq_only` or `no_classical_copy`) the share is the
 * seal alone whatever readiness and this browser's switch say, and `none` when no seal could be
 * made. Once this account is held to pairs by its own kept statement, its seal goes only with
 * both halves.
 */
export async function pqSealFieldsFor(
  contentKey: Uint8Array,
  itemId: string,
  generation: number,
  recipient: { email: string; userId?: string | null },
  senderUserId: string | null | undefined,
  known?: ListedKem | null,
): Promise<ShareSealFields> {
  if (!senderUserId || !recipient.userId) return {};
  const senderHeld = ownHeldToPairs(senderUserId);
  const keptHeld = contactHeldToSeals(recipient.userId);
  let entry: ListedKem | null;
  try {
    entry = known !== undefined ? known : await lookUp(recipient.email, senderHeld);
  } catch {
    return keptHeld ? { none: true } : {};
  }
  const listedForThem = !!entry?.userId && entry.userId.toLowerCase() === recipient.userId.toLowerCase();
  // By what is kept, or by the directory's word: their statement (`pq_only`), or that a
  // classical copy for them would be refused from this account (`no_classical_copy`).
  const recipientHeld = keptHeld || (listedForThem && (entry?.pqOnly === true || entry?.noClassicalCopy === true));
  const ends = {
    alone: pqSealAloneWritersEnabled() && listedForThem && ((entry?.pqReads ?? 0) & READS_SHARE_SEAL_ALONE) !== 0,
    recipientHeld,
    senderHeld,
  };
  // This browser's switch turns nothing off for a recipient held to seals.
  if ((!pqSealWritersEnabled() && !recipientHeld) || !listedForThem || !entry) return ruledShareSeal(null, ends);
  // The seal's signature goes as a pair once the ML-DSA code is loaded; should it not load, the
  // Ed25519 half goes alone, as before.
  await ensureMlDsa().catch(() => {});
  const sealed = await sealShareKey({
    contentKey, itemId, generation, senderUserId, recipientUserId: recipient.userId,
    recipientKemHex: entry.kemPublicKey, kemStatementSignatureHex: entry.kemKeySignature,
  });
  return ruledShareSeal(sealed, ends);
}

/** For tests: forget what was looked up. */
export function forgetListedKemKeys(): void {
  listed.clear();
}
