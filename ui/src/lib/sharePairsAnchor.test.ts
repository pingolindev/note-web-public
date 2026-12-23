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

// The anchor for Note's share seals: from the lowest generation at which this browser saw an item's
// share seal with a verified ML-DSA half, a seal of that item without its half is refused
// (lib/keyOps); below it the Ed25519 half decides. The anchor only goes down, comes from nothing
// but a verified half, and is kept like the pins.

import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import sodiumInit from 'libsodium-wrappers';
import {
  deriveXWingSeed, xwingPublicKey, sealToXWing, noteContentKeyAad, noteShareXWingSignatureDigest,
  NOTE_CONTENT_KEY_XWING_CONTEXT,
} from './pqSeal';
import { accountPqKeysStatement, deriveMlDsaSeed, hybridSign, mlDsaPublicKey, mlDsaSign } from './pqSign';

let sodium: typeof sodiumInit;
beforeAll(async () => {
  await sodiumInit.ready;
  sodium = sodiumInit;
});

function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() { return m.size; },
    clear: () => m.clear(),
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    key: (i: number) => [...m.keys()][i] ?? null,
    removeItem: (k: string) => { m.delete(k); },
    setItem: (k: string, v: string) => { m.set(k, String(v)); },
  } as Storage;
}

const b64 = (b: Uint8Array) => sodium.to_base64(b, sodium.base64_variants.ORIGINAL);
const ME = '6f1c2a54-3b7e-4d2a-9c11-0a8b7e6d5c4f';
const OWNER = '11111111-2222-4333-8444-555555555555';
const ITEM = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const OTHER_ITEM = 'bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const OWNER_ROOT = new Uint8Array(32).fill(5);
const bytesOf = (id: string) => Uint8Array.from(Buffer.from(id.replace(/-/g, ''), 'hex'));

let crypto: typeof import('./crypto');
let keyOps: typeof import('./keyOps');
let account: typeof import('./account');
let anchor: typeof import('./sharePairsAnchor');

beforeEach(async () => {
  vi.stubGlobal('sessionStorage', memoryStorage());
  vi.stubGlobal('localStorage', memoryStorage());
  vi.resetModules();
  crypto = await import('./crypto');
  await crypto.initCrypto();
  account = await import('./account');
  anchor = await import('./sharePairsAnchor');
  keyOps = await import('./keyOps');
  account.setTabAccount(ME);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the anchor store', () => {
  it('requires nothing until a half is seen, then from that generation on', () => {
    expect(anchor.halfRequired(ITEM, 5)).toBe(false);
    anchor.noteVerifiedHalf(ITEM, 3);
    expect(anchor.halfRequired(ITEM, 2)).toBe(false);
    expect(anchor.halfRequired(ITEM, 3)).toBe(true);
    expect(anchor.halfRequired(ITEM.toUpperCase(), 9)).toBe(true);
    expect(anchor.halfRequired(OTHER_ITEM, 9)).toBe(false);
  });

  it('only goes down', () => {
    anchor.noteVerifiedHalf(ITEM, 3);
    anchor.noteVerifiedHalf(ITEM, 7);
    expect(anchor.halfRequired(ITEM, 3)).toBe(true);
    anchor.noteVerifiedHalf(ITEM, 1);
    expect(anchor.halfRequired(ITEM, 1)).toBe(true);
    expect(anchor.halfRequired(ITEM, 0)).toBe(false);
  });

  it('is kept trust: a sign-out keeps it, an erasure of the account removes it', () => {
    anchor.noteVerifiedHalf(ITEM, 2);
    account.clearAllAccountStores();
    expect(anchor.halfRequired(ITEM, 2)).toBe(true);
    account.forgetAccountStores(ME);
    expect(anchor.halfRequired(ITEM, 2)).toBe(false);
  });

  it('keeps nothing and requires nothing before the account is confirmed', () => {
    account.setTabAccount(null);
    anchor.noteVerifiedHalf(ITEM, 2);
    expect(anchor.halfRequired(ITEM, 2)).toBe(false);
    account.setTabAccount(ME);
    expect(anchor.halfRequired(ITEM, 2)).toBe(false);
  });
});

/** Signs in a tab whose client-key blob carries `root` (as the account site writes it). */
async function tabWithRoot(root: Uint8Array) {
  const sharing = sodium.crypto_box_keypair();
  const signing = sodium.crypto_sign_keypair();
  const clientKey = sodium.randombytes_buf(32);
  const seal = (plain: Uint8Array) => {
    const nonce = sodium.randombytes_buf(24);
    return { ct: b64(sodium.crypto_secretbox_easy(plain, nonce, clientKey)), nonce: b64(nonce) };
  };
  const priv = seal(sharing.privateKey);
  const sign = seal(signing.privateKey.subarray(0, 32));
  const pq = seal(root);
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
    success: true,
    data: {
      client_key: null,
      encrypted_private_key: priv.ct, encrypted_private_key_nonce: priv.nonce,
      encrypted_signing_private_key: sign.ct, encrypted_signing_private_key_nonce: sign.nonce,
      encrypted_pq_root: pq.ct, encrypted_pq_root_nonce: pq.nonce,
    },
  }), { status: 200, headers: { 'content-type': 'application/json' } })));
  const kem = xwingPublicKey(sodium, deriveXWingSeed(root));
  crypto.expectAccount(crypto.accountKeysFrom(ME, b64(sharing.publicKey), b64(signing.publicKey), b64(kem)));
  expect((await crypto.restoreFromClientKey('/api/v1', b64(clientKey))).ok).toBe(true);
  expect(crypto.hasPqRoot()).toBe(true);
}

type Pair = { publicKey: Uint8Array; privateKey: Uint8Array };

/** The owner's keys pinned here, and with `mldsa` their ML-DSA key from their own statement. */
async function pinOwner(owner: Pair, mldsa: boolean) {
  const sharing = sodium.randombytes_buf(32);
  crypto.pinUserKeys(OWNER, sodium.to_hex(sharing), sodium.to_hex(owner.publicKey));
  if (!mldsa) return;
  const kem = xwingPublicKey(sodium, deriveXWingSeed(OWNER_ROOT));
  const seed = deriveMlDsaSeed(OWNER_ROOT);
  const key = mlDsaPublicKey(seed);
  const pair = hybridSign(sodium, owner.privateKey, seed, accountPqKeysStatement(OWNER, sharing, kem, key));
  expect(await crypto.pinUserMldsaKey(OWNER, {
    sharingPubkeyHex: sodium.to_hex(sharing), signingPubkeyHex: sodium.to_hex(owner.publicKey), kemPubkeyHex: sodium.to_hex(kem),
    mldsaPubkeyHex: sodium.to_hex(key), pqKeysSignatureHex: sodium.to_hex(pair.ed25519), pqKeysMldsaSignatureHex: sodium.to_hex(pair.mldsa),
  })).toBe('NewPinning');
}

/** The owner's seal of `key` at `generation` to the X-Wing key of `root`, with its ML-DSA half if asked. */
function sealAt(root: Uint8Array, key: Uint8Array, owner: Pair, generation: number, withHalf: boolean) {
  const kem = xwingPublicKey(sodium, deriveXWingSeed(root));
  const sealed = sealToXWing(sodium, kem, key, NOTE_CONTENT_KEY_XWING_CONTEXT, noteContentKeyAad(bytesOf(ITEM), generation, bytesOf(ME)));
  const digest = noteShareXWingSignatureDigest(bytesOf(OWNER), bytesOf(ME), bytesOf(ITEM), generation, sealed, kem);
  return {
    sealB64: b64(sealed),
    signatureHex: sodium.to_hex(sodium.crypto_sign_detached(digest, owner.privateKey)),
    signerHex: sodium.to_hex(owner.publicKey),
    senderUserId: OWNER,
    recipientUserId: ME,
    itemId: ITEM,
    generation,
    ...(withHalf ? { mldsaHex: sodium.to_hex(mlDsaSign(deriveMlDsaSeed(OWNER_ROOT), digest)) } : {}),
  };
}

describe('share seals through keyOps, with the anchor', () => {
  async function setUp(mldsaPinned: boolean) {
    const root = sodium.randombytes_buf(32);
    await tabWithRoot(root);
    await crypto.ensureMlDsa();
    const owner = sodium.crypto_sign_keypair();
    await pinOwner(owner, mldsaPinned);
    return { root, owner };
  }

  it('a seal without its half stands until one with a verified half is seen, then not from that generation on', async () => {
    const { root, owner } = await setUp(true);
    const key = sodium.randombytes_buf(32);
    expect(await keyOps.checkShareSeal(sealAt(root, key, owner, 3, false), key)).toBe('same');
    expect(await keyOps.checkShareSeal(sealAt(root, key, owner, 3, true), key)).toBe('same');
    expect(anchor.halfRequired(ITEM, 3)).toBe(true);
    expect(await keyOps.checkShareSeal(sealAt(root, key, owner, 3, false), key)).toBe('aside');
    expect(await keyOps.checkShareSeal(sealAt(root, key, owner, 4, false), key)).toBe('aside');
    expect(await keyOps.checkShareSeal(sealAt(root, key, owner, 2, false), key)).toBe('same');
    expect(await keyOps.checkShareSeal(sealAt(root, key, owner, 4, true), key)).toBe('same');
  });

  it('a seal alone without its half opens nothing from the anchor on, and one with it still opens', async () => {
    const { root, owner } = await setUp(true);
    const key = sodium.randombytes_buf(32);
    expect(await keyOps.openShareSeal(sealAt(root, key, owner, 5, true))).toEqual(key);
    expect(await keyOps.openShareSeal(sealAt(root, key, owner, 5, false))).toBeNull();
    expect(await keyOps.openShareSeal(sealAt(root, key, owner, 6, true))).toEqual(key);
    expect(await keyOps.openShareSeal(sealAt(root, key, owner, 4, false))).toEqual(key);
  });

  it('a half under no pinned ML-DSA key sets no anchor: it was not checked', async () => {
    const { root, owner } = await setUp(false);
    const key = sodium.randombytes_buf(32);
    expect(await keyOps.checkShareSeal(sealAt(root, key, owner, 3, true), key)).toBe('same');
    expect(anchor.halfRequired(ITEM, 3)).toBe(false);
    expect(await keyOps.checkShareSeal(sealAt(root, key, owner, 3, false), key)).toBe('same');
  });

  it('a seal that does not stand sets no anchor', async () => {
    const { root, owner } = await setUp(true);
    const key = sodium.randombytes_buf(32);
    expect(await keyOps.checkShareSeal(sealAt(root, key, owner, 3, true), sodium.randombytes_buf(32))).toBe('another');
    expect(anchor.halfRequired(ITEM, 3)).toBe(false);
  });
});
