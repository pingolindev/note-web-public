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
 * The pass that pins contacts' ML-DSA keys (post-quantum signatures) beside
 * the keys the inbox pinned for them.
 *
 * It asks `/users/public-keys` (with `include_mldsa`) only about contacts pinned here with no
 * ML-DSA key yet, each at most once an hour on a page (a contact who never published one would
 * otherwise be asked about on every inbox load): about 10 KB of hex a contact. Each key goes
 * through `pinUserMldsaKey`, which takes it only beside a matching pin and only when the
 * statement verifies with the pinned signing key. Nothing here fails the inbox: a refusal or a
 * failure waits for the next load.
 */
import type { MlDsaPinState } from './crypto';

/** A contact to ask about: their account id and the address the lookup takes. */
export interface ContactToAsk {
  userId: string;
  email: string;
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
}

export const MLDSA_ASK_INTERVAL_MS = 60 * 60 * 1000;

export interface ContactMlDsaPassResult {
  asked: string[];
  pinned: string[];
  matched: string[];
  /** Another key than the one pinned: refused, the pinned key stays. */
  changed: string[];
  refused: string[];
}

export async function pinContactsMldsaKeys(contacts: ContactToAsk[], deps: ContactMlDsaPassDeps): Promise<ContactMlDsaPassResult> {
  const result: ContactMlDsaPassResult = { asked: [], pinned: [], matched: [], changed: [], refused: [] };
  const byId = new Map<string, string>();
  for (const c of contacts) {
    const id = deps.canonical(c.userId);
    if (!id || byId.has(id) || !deps.isPinned(id) || deps.pinnedKey(id) !== null) continue;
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
      console.warn("[note] contacts' ML-DSA keys not read:", e);
      continue;
    }
    for (const u of users) {
      const id = u.user_id ? deps.canonical(u.user_id) : null;
      // An address this batch asked about, and the account asked about under it; each once.
      if (!id || done.has(id) || !askedHere.has(u.email.toLowerCase())) continue;
      if (!byId.has(id) || byId.get(id)!.toLowerCase() !== u.email.toLowerCase()) continue;
      done.add(id);
      const { sharing_public_key: sharing, signing_public_key: signing, kem_public_key: kem } = u;
      const { mldsa_public_key: mldsa, pq_keys_signature: ed25519, pq_keys_mldsa_signature: mldsaSignature } = u;
      if (!sharing || !signing || !kem || !mldsa || !ed25519 || !mldsaSignature) continue;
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
        console.warn(`[note] ${id}'s ML-DSA key not pinned:`, e);
      }
    }
  }
  return result;
}
