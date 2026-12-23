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
 * The pass that pins contacts' ML-DSA keys (post-quantum signatures) beside the keys
 * the inbox pinned for them.
 *
 * It asks `/users/public-keys` (with `include_mldsa`) only about contacts pinned here with no
 * ML-DSA key yet, each at most once an hour on a page (a contact who never published one would
 * otherwise be asked about on every inbox load): about 10 KB of hex a contact. Each key goes
 * through `pinUserMldsaKey`, which takes it only beside a matching pin and only when the
 * statement verifies with the pinned signing key. Nothing here fails the inbox: a refusal or a
 * failure waits for the next load.
 *
 * The same pass keeps contacts' post-quantum-only statements. The inbox says, cheaply, which
 * senders have made one; for one of them whose statement this browser has not kept, the same
 * lookup is asked, under the same hourly limit, and the statement goes through
 * `keepContactPqOnly`, which keeps it only when it verifies under the keys pinned for the
 * contact, the ML-DSA key just pinned included. The inbox's word is only the reason to ask: a
 * sender it does not name loses nothing that was kept, and the writers' rule (lib/pqWriters)
 * acts on a kept statement.
 */
import type { MlDsaPinState } from './crypto';
import { errorLine } from './errorLine';

/** A contact to ask about: their account id and the address the lookup takes. */
export interface ContactToAsk {
  userId: string;
  email: string;
  /** The directory said this contact has made their post-quantum-only statement for Note. */
  saidPqOnly?: boolean;
}

/** A user as `/users/public-keys` with `include_mldsa` answers them (the fields this pass reads). */
export interface ListedMlDsaUser {
  email: string;
  user_id: string | null;
  sharing_public_key: string | null;
  signing_public_key: string | null;
  kem_public_key?: string;
  mldsa_public_key?: string;
  pq_keys_signature?: string;
  pq_keys_mldsa_signature?: string;
  /** The contact's post-quantum-only statement for Note: its Ed25519 and ML-DSA signatures (hex). */
  pq_only_signature?: string;
  pq_only_mldsa_signature?: string;
}

export interface ContactMlDsaPassDeps {
  /** One lookup of at most `batch` addresses; throws when it can't be had. */
  lookup: (emails: string[]) => Promise<ListedMlDsaUser[]>;
  batch: number;
  /** Whether the contact is pinned here (a classical pin, not a conflict). */
  isPinned: (userId: string) => boolean;
  /** The ML-DSA key pinned for the contact, or null (crypto getPinnedUserMldsaKey). */
  pinnedKey: (userId: string) => string | null;
  /** crypto pinUserMldsaKey. */
  pin: (userId: string, served: {
    sharingPubkeyHex: string; signingPubkeyHex: string; kemPubkeyHex: string;
    mldsaPubkeyHex: string; pqKeysSignatureHex: string; pqKeysMldsaSignatureHex: string;
  }) => Promise<MlDsaPinState>;
  /** The canonical form of an account id, or null. */
  canonical: (id: string) => string | null;
  now: () => number;
  /** When each contact was last asked about, on this page. */
  asked: Map<string, number>;
  /**
   * What this browser has kept about a contact as pinned (crypto contactPqOnly): `none` is the
   * only state in which a statement is asked for and kept.
   */
  kept?: (userId: string) => 'kept' | 'none' | 'unreadable';
  /** crypto keepContactPqOnly: what came of verifying and keeping a served statement. */
  keep?: (userId: string, served: { signatureHex: string; mldsaSignatureHex: string }) => Promise<string>;
}

export const MLDSA_ASK_INTERVAL_MS = 60 * 60 * 1000;

export interface ContactMlDsaPassResult {
  asked: string[];
  pinned: string[];
  matched: string[];
  /** Another key than the one pinned: refused, the pinned key stays. */
  changed: string[];
  refused: string[];
  /** Contacts whose post-quantum-only statement was verified and kept on this pass. */
  keptOnly: string[];
  /** Contacts listed with such a statement that was not kept, with what came of it. */
  notKept: Array<{ userId: string; outcome: string }>;
}

export async function pinContactsMldsaKeys(contacts: ContactToAsk[], deps: ContactMlDsaPassDeps): Promise<ContactMlDsaPassResult> {
  const result: ContactMlDsaPassResult = { asked: [], pinned: [], matched: [], changed: [], refused: [], keptOnly: [], notKept: [] };
  const keeps = deps.kept && deps.keep ? { kept: deps.kept, keep: deps.keep } : null;
  const byId = new Map<string, string>();
  for (const c of contacts) {
    const id = deps.canonical(c.userId);
    if (!id || byId.has(id) || !deps.isPinned(id)) continue;
    // Asked about for a key not pinned yet, or for a statement the inbox named and nothing is
    // kept of: `unreadable` is left alone (nothing is written over it), `kept` is done.
    const wantsKey = deps.pinnedKey(id) === null;
    const wantsStatement = !!keeps && c.saidPqOnly === true && keeps.kept(id) === 'none';
    if (!wantsKey && !wantsStatement) continue;
    const last = deps.asked.get(id);
    if (last !== undefined && deps.now() - last < MLDSA_ASK_INTERVAL_MS) continue;
    byId.set(id, c.email);
  }
  if (byId.size === 0) return result;
  for (const id of byId.keys()) deps.asked.set(id, deps.now());
  result.asked = [...byId.keys()];
  const emails = [...byId.values()];
  const done = new Set<string>();
  for (let from = 0; from < emails.length; from += deps.batch) {
    const batch = emails.slice(from, from + deps.batch);
    const askedHere = new Set(batch.map((e) => e.toLowerCase()));
    let users: ListedMlDsaUser[];
    try {
      users = await deps.lookup(batch);
    } catch (e) {
      console.warn("[note] contacts' ML-DSA keys not read:", errorLine(e));
      continue;
    }
    for (const u of users) {
      const id = u.user_id ? deps.canonical(u.user_id) : null;
      // An address this batch asked about, and the account asked about under it; each once.
      if (!id || done.has(id) || !askedHere.has(u.email.toLowerCase())) continue;
      if (!byId.has(id) || byId.get(id)!.toLowerCase() !== u.email.toLowerCase()) continue;
      done.add(id);
      if (deps.pinnedKey(id) === null) await pinOne(id, u, deps, result);
      // After the pin: a statement is verified under the ML-DSA key pinned for the contact, so
      // one pinned a line above counts.
      const { pq_only_signature: signature, pq_only_mldsa_signature: statementMldsa } = u;
      if (!keeps || !signature || !statementMldsa || keeps.kept(id) !== 'none') continue;
      try {
        const outcome = await keeps.keep(id, { signatureHex: signature, mldsaSignatureHex: statementMldsa });
        if (outcome === 'kept' || outcome === 'already') result.keptOnly.push(id);
        else {
          result.notKept.push({ userId: id, outcome });
          console.warn(`[note] ${id}'s post-quantum-only statement not kept: ${outcome}`);
        }
      } catch (e) {
        result.notKept.push({ userId: id, outcome: 'error' });
        console.warn(`[note] ${id}'s post-quantum-only statement not kept:`, errorLine(e));
      }
    }
  }
  return result;
}

/** One listed contact's ML-DSA key through `pinUserMldsaKey`, recorded in `result`. */
async function pinOne(id: string, u: ListedMlDsaUser, deps: ContactMlDsaPassDeps, result: ContactMlDsaPassResult): Promise<void> {
  const { sharing_public_key: sharing, signing_public_key: signing, kem_public_key: kem } = u;
  const { mldsa_public_key: mldsa, pq_keys_signature: ed25519, pq_keys_mldsa_signature: mldsaSignature } = u;
  if (!sharing || !signing || !kem || !mldsa || !ed25519 || !mldsaSignature) return;
  try {
    const state = await deps.pin(id, {
      sharingPubkeyHex: sharing, signingPubkeyHex: signing, kemPubkeyHex: kem,
      mldsaPubkeyHex: mldsa, pqKeysSignatureHex: ed25519, pqKeysMldsaSignatureHex: mldsaSignature,
    });
    if (state === 'NewPinning') result.pinned.push(id);
    else if (state === 'Matched') result.matched.push(id);
    else {
      result.changed.push(id);
      console.warn(`[note] ${id}'s ML-DSA key differs from the one pinned here; the pinned one stays`);
    }
  } catch (e) {
    result.refused.push(id);
    console.warn(`[note] ${id}'s ML-DSA key not pinned:`, errorLine(e));
  }
}
