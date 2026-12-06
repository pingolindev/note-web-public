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

// Sealing to an X-Wing key (ML-KEM-768 + X25519), post-quantum: the same
// bytes as pingolin-crypto's `pq` module, which the phones get through the
// SDK. Nothing calls it yet: Note opens seals first and makes them later. The
// caller passes its loaded libsodium (1.0.22 or later: `crypto_kem_xwing_*`),
// so this module adds no import cost.
//
// Seal, version 1: 0x01 || KEM ciphertext (1120) || nonce (24) || AEAD
// ciphertext, where the AEAD is XChaCha20-Poly1305 under
// BLAKE3 derive_key(context, X-Wing shared secret) with the caller's aad.

import { blake3 } from '@noble/hashes/blake3';

type Sodium = typeof import('libsodium-wrappers').default;

export const XWING_PUBLIC_KEY_BYTES = 1216;
export const XWING_SECRET_KEY_BYTES = 32;
export const XWING_CIPHERTEXT_BYTES = 1120;
export const XWING_SEAL_VERSION = 1;
const NONCE_BYTES = 24;
const TAG_BYTES = 16;
export const XWING_SEAL_OVERHEAD = 1 + XWING_CIPHERTEXT_BYTES + NONCE_BYTES + TAG_BYTES;

/** The account's post-quantum root, from its master key. */
export function derivePqRoot(masterKey: Uint8Array): Uint8Array {
  return blake3(masterKey, { context: 'pingolin.account.pq_root.v1', dkLen: 32 });
}

/** The account's X-Wing seed (its secret key), from the root. */
export function deriveXWingSeed(pqRoot: Uint8Array): Uint8Array {
  return blake3(pqRoot, { context: 'pingolin.account.xwing_seed.v1', dkLen: 32 });
}

/** The public key a seed expands to. */
export function xwingPublicKey(sodium: Sodium, seed: Uint8Array): Uint8Array {
  const pair = sodium.crypto_kem_xwing_seed_keypair(seed);
  sodium.memzero(pair.privateKey);
  return pair.publicKey;
}

/**
 * Seal `payload` for the holder of `recipient`'s seed. `context` names the use
 * (`pingolin.<use>.xwing.v1`); `aad` is authenticated, not encrypted.
 * `fixed` is for test vectors only: reusing its values breaks the seal.
 */
export function sealToXWing(
  sodium: Sodium,
  recipient: Uint8Array,
  payload: Uint8Array,
  context: string,
  aad: Uint8Array,
  fixed?: { encapsulationRandomness: Uint8Array; nonce: Uint8Array },
): Uint8Array {
  if (recipient.length !== XWING_PUBLIC_KEY_BYTES) throw new Error('not an X-Wing public key');
  const { ciphertext, sharedSecret } = fixed
    ? sodium.crypto_kem_xwing_enc_deterministic(recipient, fixed.encapsulationRandomness)
    : sodium.crypto_kem_xwing_enc(recipient);
  const key = blake3(sharedSecret, { context, dkLen: 32 });
  sodium.memzero(sharedSecret);
  const nonce = fixed ? fixed.nonce : sodium.randombytes_buf(NONCE_BYTES);
  const sealed = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(payload, aad.length ? aad : null, null, nonce, key);
  sodium.memzero(key);
  const out = new Uint8Array(1 + ciphertext.length + NONCE_BYTES + sealed.length);
  out[0] = XWING_SEAL_VERSION;
  out.set(ciphertext, 1);
  out.set(nonce, 1 + ciphertext.length);
  out.set(sealed, 1 + ciphertext.length + NONCE_BYTES);
  return out;
}

/** Open a seal made with the same context and aad, or null. */
export function openFromXWing(
  sodium: Sodium,
  seed: Uint8Array,
  sealed: Uint8Array,
  context: string,
  aad: Uint8Array,
): Uint8Array | null {
  if (sealed.length < XWING_SEAL_OVERHEAD || sealed[0] !== XWING_SEAL_VERSION) return null;
  const kemCiphertext = sealed.subarray(1, 1 + XWING_CIPHERTEXT_BYTES);
  const nonce = sealed.subarray(1 + XWING_CIPHERTEXT_BYTES, 1 + XWING_CIPHERTEXT_BYTES + NONCE_BYTES);
  const body = sealed.subarray(1 + XWING_CIPHERTEXT_BYTES + NONCE_BYTES);
  const sharedSecret = sodium.crypto_kem_xwing_dec(kemCiphertext, seed);
  const key = blake3(sharedSecret, { context, dkLen: 32 });
  sodium.memzero(sharedSecret);
  try {
    return sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(null, body, aad.length ? aad : null, nonce, key);
  } catch {
    return null;
  } finally {
    sodium.memzero(key);
  }
}

/** What an account signs to publish its X-Wing key: domain, user id (16 bytes), sharing key, X-Wing key. */
export function accountKemKeyStatement(userId: string, sharingPublicKey: Uint8Array, kemPublicKey: Uint8Array): Uint8Array {
  const hex = userId.replace(/-/g, '');
  if (!/^[0-9a-f]{32}$/i.test(hex)) throw new Error('not a UUID');
  const id = Uint8Array.from(hex.match(/../g)!.map((b) => parseInt(b, 16)));
  const domain = new TextEncoder().encode('pingolin.sig.v1.account_kem_key\0');
  const out = new Uint8Array(domain.length + 16 + sharingPublicKey.length + kemPublicKey.length);
  out.set(domain, 0);
  out.set(id, domain.length);
  out.set(sharingPublicKey, domain.length + 16);
  out.set(kemPublicKey, domain.length + 16 + sharingPublicKey.length);
  return out;
}

// ---------------------------------------------------------------------------
// A share's content key sealed to the recipient's X-Wing key
// (pingolin-crypto src/pq_note_share.rs), beside the classical sealed
// box of the same key. Vectors: testdata/xwing-note-share-vectors.json
// (pinned in pqSeal.test.ts).

/** The context of an item's content key sealed to a share's recipient. */
export const NOTE_CONTENT_KEY_XWING_CONTEXT = 'pingolin.note_content_key.xwing.v1';
/** The signature domain of a share's X-Wing seal: the classical one with `.xwing` appended. */
export const DOMAIN_NOTE_SHARE_INVITE_XWING = 'pingolin.sig.v1.note_share_invite.xwing';
const SIG_CONTEXT = 'pingolin.sig.v1.context_key';

function u32le(n: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n >>> 0, true);
  return b;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** `"pingolin note key\0" || item || u32le(generation) || recipient`. */
export function noteContentKeyAad(itemId: Uint8Array, generation: number, recipient: Uint8Array): Uint8Array {
  return concat([new TextEncoder().encode('pingolin note key\0'), itemId, u32le(generation), recipient]);
}

/**
 * What the sharer signs for a share's X-Wing seal (pingolin-crypto
 * `note_share_xwing_signature_digest`): Track's X-Wing wrap digest with the item where the
 * circle goes and no place, u32le length prefixes, covering the whole seal and the
 * recipient's X-Wing key.
 */
export function noteShareXWingSignatureDigest(
  sender: Uint8Array,
  recipient: Uint8Array,
  itemId: Uint8Array,
  generation: number,
  seal: Uint8Array,
  recipientKem: Uint8Array,
): Uint8Array {
  const lp = (b: Uint8Array | null) => concat([u32le(b ? b.length : 0), b ?? new Uint8Array(0)]);
  const msg = concat([lp(sender), lp(recipient), lp(itemId), lp(null), u32le(generation), lp(seal), lp(recipientKem)]);
  const key = blake3(new TextEncoder().encode(DOMAIN_NOTE_SHARE_INVITE_XWING), { context: SIG_CONTEXT, dkLen: 32 });
  return blake3(msg, { key, dkLen: 32 });
}
