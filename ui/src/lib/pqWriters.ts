/**
 * Post-quantum writers: whether this page seals share content keys to recipients'
 * X-Wing keys beside the classical sealed boxes, and the fields it adds. On for
 * the dev site, off elsewhere (the product site, the app shells) until writers are
 * turned on there; localStorage `pq-seal-writers` set to 'true' or 'false' decides
 * when present. A seal only ever goes beside a classical box, so readers that do
 * not know seals are unaffected either way.
 */
import { apiRequest } from './apiClient';
import { sealShareKey } from './keyOps';
import { ensureMlDsa } from './crypto';

const LOCAL_SWITCH = 'pq-seal-writers';

export function pqSealWritersEnabled(): boolean {
  try {
    const set = globalThis.localStorage?.getItem(LOCAL_SWITCH);
    if (set === 'true' || set === 'false') return set === 'true';
  } catch {
    // No storage (a worker, private mode).
  }
  const host = (globalThis as { location?: { hostname?: unknown } }).location?.hostname;
  return typeof host === 'string' && (host === 'pingolindev.com' || host.endsWith('.pingolindev.com'));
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
}

const LOOKUP_TTL_MS = 10 * 60 * 1000;
const listed = new Map<string, { at: number; value: ListedKem | null }>();

/** The address's listed X-Wing key, looked up once in ten minutes; null when there is none to be had. */
async function lookUp(email: string): Promise<ListedKem | null> {
  const key = email.trim().toLowerCase();
  const kept = listed.get(key);
  if (kept && Date.now() - kept.at < LOOKUP_TTL_MS) return kept.value;
  const r = await apiRequest<{
    users: {
      email: string; user_id: string | null; kem_public_key?: string | null; kem_key_signature?: string | null; pq_reads?: number | null;
    }[];
  }>('/api/v1/users/public-keys', { method: 'POST', body: { emails: [key] } });
  if (!r.success) return null;
  const u = (r.data.users ?? []).find((x) => x.email?.toLowerCase() === key);
  const value = u
    ? { userId: u.user_id, kemPublicKey: u.kem_public_key ?? null, kemKeySignature: u.kem_key_signature ?? null, pqReads: u.pq_reads ?? null }
    : null;
  listed.set(key, { at: Date.now(), value });
  return value;
}

/**
 * The seal fields for one share request (`pq_wrapped_key`, `pq_wrap_signature`), or none: when
 * writers are off, the recipient has no account or listed key, the listing names another
 * account than the one the classical box is for, or keyOps.sealShareKey declines.
 * `known`: what a lookup the caller already made listed (a re-key looks every holder up).
 * `alone`: the share goes as the seal alone: the caller leaves the classical box out.
 */
export async function pqSealFieldsFor(
  contentKey: Uint8Array,
  itemId: string,
  generation: number,
  recipient: { email: string; userId?: string | null },
  senderUserId: string | null | undefined,
  known?: ListedKem | null,
): Promise<{ pq_wrapped_key?: string; pq_wrap_signature?: string; pq_wrap_signature_mldsa?: string; alone?: boolean }> {
  if (!pqSealWritersEnabled() || !senderUserId || !recipient.userId) return {};
  let entry: ListedKem | null;
  try {
    entry = known !== undefined ? known : await lookUp(recipient.email);
  } catch {
    return {};
  }
  if (!entry?.userId || entry.userId.toLowerCase() !== recipient.userId.toLowerCase()) return {};
  // The seal's signature goes as a pair once the ML-DSA code is loaded; should it not load,
  // the Ed25519 half goes alone, as before.
  await ensureMlDsa().catch(() => {});
  const sealed = await sealShareKey({
    contentKey, itemId, generation, senderUserId, recipientUserId: recipient.userId,
    recipientKemHex: entry.kemPublicKey, kemStatementSignatureHex: entry.kemKeySignature,
  });
  if (!sealed) return {};
  const alone = pqSealAloneWritersEnabled() && ((entry.pqReads ?? 0) & READS_SHARE_SEAL_ALONE) !== 0;
  return {
    pq_wrapped_key: sealed.pqWrappedKeyB64,
    pq_wrap_signature: sealed.pqWrapSignatureHex,
    ...(sealed.pqWrapSignatureMldsaHex ? { pq_wrap_signature_mldsa: sealed.pqWrapSignatureMldsaHex } : {}),
    ...(alone ? { alone: true } : {}),
  };
}

/** For tests: forget what was looked up. */
export function forgetListedKemKeys(): void {
  listed.clear();
}
