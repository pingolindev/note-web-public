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

// Post-quantum: a share's X-Wing seal beside its classical sealed box. With the account root
// in the tab, a seal signed by the pinned sender that holds the same content key is `same`;
// one that holds another key is `another` (the share is refused); anything that does not
// verify or open, or a tab without the root, is `aside` (the classical box stands).

import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import sodiumInit from 'libsodium-wrappers';
import {
  deriveXWingSeed, xwingPublicKey, sealToXWing, noteContentKeyAad, noteShareXWingSignatureDigest,
  NOTE_CONTENT_KEY_XWING_CONTEXT, accountKemKeyStatement,
} from './pqSeal';
import { accountPqKeysStatement, deriveMlDsaSeed, hybridSign, mlDsaPublicKey, mlDsaSign, mlDsaVerify } from './pqSign';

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
const bytesOf = (id: string) => Uint8Array.from(Buffer.from(id.replace(/-/g, ''), 'hex'));

let crypto: typeof import('./crypto');

beforeEach(async () => {
  vi.stubGlobal('sessionStorage', memoryStorage());
  vi.stubGlobal('localStorage', memoryStorage());
  vi.resetModules();
  crypto = await import('./crypto');
  await crypto.initCrypto();
});

afterEach(() => {
  vi.unstubAllGlobals();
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

/** The owner's seal of `key` to the X-Wing key of `root`, signed by `signer` (or spoiled). */
function sealFor(root: Uint8Array, key: Uint8Array, signer: { privateKey: Uint8Array }, generation = 3, spoil = false) {
  const kem = xwingPublicKey(sodium, deriveXWingSeed(root));
  const sealed = sealToXWing(sodium, kem, key, NOTE_CONTENT_KEY_XWING_CONTEXT, noteContentKeyAad(bytesOf(ITEM), generation, bytesOf(ME)));
  const digest = noteShareXWingSignatureDigest(bytesOf(OWNER), bytesOf(ME), bytesOf(ITEM), generation, sealed, kem);
  const signature = sodium.crypto_sign_detached(digest, signer.privateKey);
  if (spoil) signature[0] ^= 1;
  return { sealB64: b64(sealed), signatureHex: sodium.to_hex(signature) };
}

function check(seal: { sealB64: string; signatureHex: string }, signerHex: string, key: Uint8Array, generation = 3) {
  return crypto.checkNoteShareXWingSeal({
    ...seal, signerHex, senderUserId: OWNER, recipientUserId: ME, itemId: ITEM, generation,
  }, key);
}

describe('a share\'s X-Wing seal beside its classical box', () => {
  it('holding the same key, signed by the pinned sender, is the same', async () => {
    const root = sodium.randombytes_buf(32);
    await tabWithRoot(root);
    const owner = sodium.crypto_sign_keypair();
    const key = sodium.randombytes_buf(32);
    expect(check(sealFor(root, key, owner), sodium.to_hex(owner.publicKey), key)).toBe('same');
  });

  it('holding another key, validly signed, is another: the share is refused', async () => {
    const root = sodium.randombytes_buf(32);
    await tabWithRoot(root);
    const owner = sodium.crypto_sign_keypair();
    expect(check(sealFor(root, sodium.randombytes_buf(32), owner), sodium.to_hex(owner.publicKey), sodium.randombytes_buf(32)))
      .toBe('another');
  });

  it('is set aside when the signature fails, another key signed it, or the generation differs', async () => {
    const root = sodium.randombytes_buf(32);
    await tabWithRoot(root);
    const owner = sodium.crypto_sign_keypair();
    const key = sodium.randombytes_buf(32);
    expect(check(sealFor(root, key, owner, 3, true), sodium.to_hex(owner.publicKey), key)).toBe('aside');
    expect(check(sealFor(root, key, sodium.crypto_sign_keypair()), sodium.to_hex(owner.publicKey), key)).toBe('aside');
    expect(check(sealFor(root, key, owner, 3), sodium.to_hex(owner.publicKey), key, 4)).toBe('aside');
    expect(check({ sealB64: 'not base64!', signatureHex: '00' }, sodium.to_hex(owner.publicKey), key)).toBe('aside');
  });

  it('is set aside in a tab without the root, and when sealed to another root', async () => {
    const owner = sodium.crypto_sign_keypair();
    const key = sodium.randombytes_buf(32);
    expect(check(sealFor(sodium.randombytes_buf(32), key, owner), sodium.to_hex(owner.publicKey), key)).toBe('aside');
    await tabWithRoot(sodium.randombytes_buf(32));
    expect(check(sealFor(sodium.randombytes_buf(32), key, owner), sodium.to_hex(owner.publicKey), key)).toBe('aside');
  });
});

describe('a share whose key is a seal alone (5b)', () => {
  const open = (seal: { sealB64: string; signatureHex: string }, signerHex: string, generation = 3) =>
    crypto.openNoteShareXWingSeal({ ...seal, signerHex, senderUserId: OWNER, recipientUserId: ME, itemId: ITEM, generation });

  it('gives its key under the sender\'s key, and nothing for anything else', async () => {
    const root = sodium.randombytes_buf(32);
    await tabWithRoot(root);
    const owner = sodium.crypto_sign_keypair();
    const key = sodium.randombytes_buf(32);
    const opened = open(sealFor(root, key, owner), sodium.to_hex(owner.publicKey));
    expect(opened && sodium.to_hex(opened)).toBe(sodium.to_hex(key));
    expect(open(sealFor(root, key, owner, 3, true), sodium.to_hex(owner.publicKey))).toBeNull();
    expect(open(sealFor(root, key, sodium.crypto_sign_keypair()), sodium.to_hex(owner.publicKey))).toBeNull();
    expect(open(sealFor(root, key, owner, 3), sodium.to_hex(owner.publicKey), 4)).toBeNull();
    expect(open(sealFor(sodium.randombytes_buf(32), key, owner), sodium.to_hex(owner.publicKey))).toBeNull();
  });

  it('opens nothing in a tab without the root', () => {
    const owner = sodium.crypto_sign_keypair();
    expect(open(sealFor(sodium.randombytes_buf(32), sodium.randombytes_buf(32), owner), sodium.to_hex(owner.publicKey))).toBeNull();
  });
});

describe("a share seal signature's ML-DSA half", () => {
  const OWNER_ROOT = new Uint8Array(32).fill(5);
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
  /** The owner's ML-DSA half over a seal's digest, by `mldsaRoot`'s key, spoilt if asked. */
  function halfFor(root: Uint8Array, seal: { sealB64: string }, mldsaRoot = OWNER_ROOT, spoil = false) {
    const kem = xwingPublicKey(sodium, deriveXWingSeed(root));
    const sealBytes = sodium.from_base64(seal.sealB64, sodium.base64_variants.ORIGINAL);
    const digest = noteShareXWingSignatureDigest(bytesOf(OWNER), bytesOf(ME), bytesOf(ITEM), 3, sealBytes, kem);
    const half = mlDsaSign(deriveMlDsaSeed(mldsaRoot), digest);
    if (spoil) half[0] ^= 1;
    return sodium.to_hex(half);
  }
  const checkWith = (seal: { sealB64: string; signatureHex: string }, signerHex: string, key: Uint8Array, mldsaHex?: string) =>
    crypto.checkNoteShareXWingSeal({ ...seal, signerHex, senderUserId: OWNER, recipientUserId: ME, itemId: ITEM, generation: 3, mldsaHex }, key);
  const openWith = (seal: { sealB64: string; signatureHex: string }, signerHex: string, mldsaHex?: string) =>
    crypto.openNoteShareXWingSeal({ ...seal, signerHex, senderUserId: OWNER, recipientUserId: ME, itemId: ITEM, generation: 3, mldsaHex });

  it('refuses a half from a sender whose ML-DSA key is pinned before the ML-DSA code is loaded', async () => {
    const root = sodium.randombytes_buf(32);
    await tabWithRoot(root);
    const owner = sodium.crypto_sign_keypair();
    await pinOwner(owner, true);
    const key = sodium.randombytes_buf(32);
    const seal = sealFor(root, key, owner);
    expect(checkWith(seal, sodium.to_hex(owner.publicKey), key, halfFor(root, seal))).toBe('aside');
  });

  it('takes a pair under the pinned keys, and sets aside a spoilt half or one by another key', async () => {
    const root = sodium.randombytes_buf(32);
    await tabWithRoot(root);
    await crypto.ensureMlDsa();
    const owner = sodium.crypto_sign_keypair();
    await pinOwner(owner, true);
    const key = sodium.randombytes_buf(32);
    const seal = sealFor(root, key, owner);
    const ownerHex = sodium.to_hex(owner.publicKey);
    expect(checkWith(seal, ownerHex, key, halfFor(root, seal))).toBe('same');
    expect(checkWith(seal, ownerHex, key, halfFor(root, seal, OWNER_ROOT, true))).toBe('aside');
    expect(checkWith(seal, ownerHex, key, halfFor(root, seal, new Uint8Array(32).fill(9)))).toBe('aside');
    expect(checkWith(seal, ownerHex, key)).toBe('same');
    expect(sodium.to_hex(openWith(seal, ownerHex, halfFor(root, seal))!)).toBe(sodium.to_hex(key));
    expect(openWith(seal, ownerHex, halfFor(root, seal, OWNER_ROOT, true))).toBeNull();
  });

  it('lets the Ed25519 half decide when no ML-DSA key is pinned for the sender', async () => {
    const root = sodium.randombytes_buf(32);
    await tabWithRoot(root);
    await crypto.ensureMlDsa();
    const owner = sodium.crypto_sign_keypair();
    await pinOwner(owner, false);
    const key = sodium.randombytes_buf(32);
    const seal = sealFor(root, key, owner);
    expect(checkWith(seal, sodium.to_hex(owner.publicKey), key, halfFor(root, seal, OWNER_ROOT, true))).toBe('same');
  });

  it("writes the half with a seal once the ML-DSA code is loaded, by this account's key", async () => {
    const root = sodium.randombytes_buf(32);
    await tabWithRoot(root);
    await crypto.ensureMlDsa();
    const sharing = sodium.crypto_box_keypair();
    const signing = sodium.crypto_sign_keypair();
    const kem = xwingPublicKey(sodium, deriveXWingSeed(sodium.randombytes_buf(32)));
    crypto.pinUserKeys(OWNER, sodium.to_hex(sharing.publicKey), sodium.to_hex(signing.publicKey));
    const statement = sodium.crypto_sign_detached(accountKemKeyStatement(OWNER, sharing.publicKey, kem), signing.privateKey);
    const sealed = crypto.sealShareContentKey({
      contentKey: sodium.randombytes_buf(32), itemId: ITEM, generation: 3, senderUserId: ME, recipientUserId: OWNER,
      recipientKemHex: sodium.to_hex(kem), kemStatementSignatureHex: sodium.to_hex(statement),
    });
    expect(sealed?.pqWrapSignatureMldsaHex).toBeTruthy();
    const sealBytes = sodium.from_base64(sealed!.pqWrappedKeyB64, sodium.base64_variants.ORIGINAL);
    const digest = noteShareXWingSignatureDigest(bytesOf(ME), bytesOf(OWNER), bytesOf(ITEM), 3, sealBytes, kem);
    expect(mlDsaVerify(mlDsaPublicKey(deriveMlDsaSeed(root)), digest, sodium.from_hex(sealed!.pqWrapSignatureMldsaHex!))).toBe(true);
  });
});


describe("a share is sealed only to the X-Wing key the contact's pair-signed statement named", () => {
  it('once pinned, another key gets no seal, even with a KEM statement under their Ed25519 key', async () => {
    await tabWithRoot(sodium.randombytes_buf(32));
    await crypto.ensureMlDsa();
    const sharing = sodium.crypto_box_keypair().publicKey;
    const signing = sodium.crypto_sign_keypair();
    const ownerRoot = new Uint8Array(32).fill(7);
    const kem = xwingPublicKey(sodium, deriveXWingSeed(ownerRoot));
    const forged = xwingPublicKey(sodium, deriveXWingSeed(new Uint8Array(32).fill(0x66)));
    crypto.pinUserKeys(OWNER, sodium.to_hex(sharing), sodium.to_hex(signing.publicKey));
    const sealTo = (to: Uint8Array) => crypto.sealShareContentKey({
      contentKey: sodium.randombytes_buf(32), itemId: ITEM, generation: 3, senderUserId: ME, recipientUserId: OWNER,
      recipientKemHex: sodium.to_hex(to),
      // A KEM statement under the owner's Ed25519 key: what a forger of Ed25519 could make for any key.
      kemStatementSignatureHex: sodium.to_hex(sodium.crypto_sign_detached(accountKemKeyStatement(OWNER, sharing, to), signing.privateKey)),
    });
    expect(sealTo(forged), 'none pinned yet: the KEM statement decides').not.toBeNull();
    const seed = deriveMlDsaSeed(ownerRoot);
    const key = mlDsaPublicKey(seed);
    const pair = hybridSign(sodium, signing.privateKey, seed, accountPqKeysStatement(OWNER, sharing, kem, key));
    expect(await crypto.pinUserMldsaKey(OWNER, {
      sharingPubkeyHex: sodium.to_hex(sharing), signingPubkeyHex: sodium.to_hex(signing.publicKey), kemPubkeyHex: sodium.to_hex(kem),
      mldsaPubkeyHex: sodium.to_hex(key), pqKeysSignatureHex: sodium.to_hex(pair.ed25519), pqKeysMldsaSignatureHex: sodium.to_hex(pair.mldsa),
    })).toBe('NewPinning');
    expect(sealTo(kem)).not.toBeNull();
    expect(sealTo(forged)).toBeNull();
  });
});
