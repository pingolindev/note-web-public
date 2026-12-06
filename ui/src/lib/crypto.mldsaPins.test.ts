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

// A contact's ML-DSA key is pinned only beside their matching pin, and only when their
// account statement verifies with the pinned signing key; another key never replaces it; an
// approved key change drops it; it survives a reload (the load folds every record, pinMerge).
// The SDK and Track web follow the same rule.

import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import sodiumInit from 'libsodium-wrappers';
import { accountPqKeysStatement, deriveMlDsaSeed, hybridSign, mlDsaPublicKey } from './pqSign';
import { deriveXWingSeed, xwingPublicKey } from './pqSeal';
import { foldPins } from './pinMerge';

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

const ME = '6f1c2a54-3b7e-4d2a-9c11-0a8b7e6d5c4f';
const OTHER = '0f0f0f0f-1111-4222-8333-444455556666';
const BOB = '11111111-2222-4333-8444-555555555555';
const hex = (b: Uint8Array) => sodium.to_hex(b);

let crypto: typeof import('./crypto');
beforeEach(async () => {
  vi.stubGlobal('sessionStorage', memoryStorage());
  vi.stubGlobal('localStorage', memoryStorage());
  vi.resetModules();
  crypto = await import('./crypto');
  await crypto.initCrypto();
  crypto.loadPinnedKeysFromStorage(ME);
});
afterEach(() => vi.unstubAllGlobals());

function identity(rootByte: number) {
  return { sharing: sodium.randombytes_buf(32), signing: sodium.crypto_sign_keypair(), root: new Uint8Array(32).fill(rootByte) };
}

/** Bob's account statement as auth serves it, signed by `signer` (his own signing key by default). */
function served(who: ReturnType<typeof identity>, signer = who.signing.privateKey) {
  const kem = xwingPublicKey(sodium, deriveXWingSeed(who.root));
  const seed = deriveMlDsaSeed(who.root);
  const mldsa = mlDsaPublicKey(seed);
  const pair = hybridSign(sodium, signer, seed, accountPqKeysStatement(BOB, who.sharing, kem, mldsa));
  return {
    sharingPubkeyHex: hex(who.sharing), signingPubkeyHex: hex(who.signing.publicKey), kemPubkeyHex: hex(kem),
    mldsaPubkeyHex: hex(mldsa), pqKeysSignatureHex: hex(pair.ed25519), pqKeysMldsaSignatureHex: hex(pair.mldsa),
  };
}

describe("contacts' ML-DSA keys, pinned beside their classical keys", () => {
  it('pins only beside a matching pin, after the statement verifies with the pinned signing key, and never replaces it', async () => {
    const bob = identity(9);
    const s = served(bob);
    await expect(crypto.pinUserMldsaKey(BOB, s)).rejects.toThrow(/not pinned/);
    expect(crypto.pinUserKeys(BOB, s.sharingPubkeyHex, s.signingPubkeyHex).state).toBe('NewPinning');
    await expect(crypto.pinUserMldsaKey(BOB, s)).resolves.toBe('NewPinning');
    await expect(crypto.pinUserMldsaKey(BOB, s)).resolves.toBe('Matched');
    expect(crypto.getPinnedUserMldsaKey(BOB)).toBe(s.mldsaPubkeyHex);

    await expect(crypto.pinUserMldsaKey(BOB, served({ ...bob, root: new Uint8Array(32).fill(10) }))).resolves.toBe('Changed');
    expect(crypto.getPinnedUserMldsaKey(BOB)).toBe(s.mldsaPubkeyHex);
    const forged = served({ ...bob, root: new Uint8Array(32).fill(11) }, sodium.crypto_sign_keypair().privateKey);
    await expect(crypto.pinUserMldsaKey(BOB, forged)).rejects.toThrow(/does not verify/);
    await expect(crypto.pinUserMldsaKey(BOB, { ...s, sharingPubkeyHex: 'ee'.repeat(32) })).rejects.toThrow(/not pinned/);

    // Through a reload: the load folds every record and keeps the key.
    crypto.loadPinnedKeysFromStorage(OTHER);
    crypto.loadPinnedKeysFromStorage(ME);
    expect(crypto.getPinnedUserMldsaKey(BOB)).toBe(s.mldsaPubkeyHex);
  });

  it('goes with an approved key change; the new identity pins its own', async () => {
    const bob = identity(12);
    const s = served(bob);
    crypto.pinUserKeys(BOB, s.sharingPubkeyHex, s.signingPubkeyHex);
    await crypto.pinUserMldsaKey(BOB, s);
    const reborn = identity(14);
    crypto.approveUserKeyChange(BOB, hex(reborn.sharing), hex(reborn.signing.publicKey));
    expect(crypto.getPinnedUserMldsaKey(BOB)).toBeNull();
    const fresh = served(reborn);
    await expect(crypto.pinUserMldsaKey(BOB, fresh)).resolves.toBe('NewPinning');
  });

  it('two records of one contact keep one ML-DSA key, or none when they disagree, and a malformed one is none', () => {
    const rec = (mldsa?: string) => ({ sharingPubkeyHex: 'aa'.repeat(32), signingPubkeyHex: 'bb'.repeat(32), firstPinnedAt: 1, lastVerifiedAt: 1, ...(mldsa ? { mldsaPubkeyHex: mldsa } : {}) });
    const [a, b] = ['cc'.repeat(1952), 'dd'.repeat(1952)];
    expect(foldPins([{ [BOB]: rec(a) }, { [BOB]: rec() }]).pins[BOB].mldsaPubkeyHex).toBe(a);
    expect(foldPins([{ [BOB]: rec() }, { [BOB]: rec(a.toUpperCase()) }]).pins[BOB].mldsaPubkeyHex).toBe(a);
    expect(foldPins([{ [BOB]: rec(a) }, { [BOB]: rec(b) }]).pins[BOB].mldsaPubkeyHex).toBeUndefined();
    expect(foldPins([{ [BOB]: rec('cc') }]).pins[BOB].mldsaPubkeyHex).toBeUndefined();
  });
});

describe("a contact's X-Wing key, pinned with their ML-DSA key", () => {
  it('is the one their pair-signed statement named; another beside the same ML-DSA key is refused', async () => {
    const bob = identity(9);
    const s = served(bob);
    crypto.pinUserKeys(BOB, s.sharingPubkeyHex, s.signingPubkeyHex);
    await expect(crypto.pinUserMldsaKey(BOB, s)).resolves.toBe('NewPinning');
    expect(crypto.getPinnedUserKemKey(BOB)).toBe(s.kemPubkeyHex);
    // Both halves made with Bob's keys, the same ML-DSA key, another X-Wing key.
    const otherKem = xwingPublicKey(sodium, deriveXWingSeed(new Uint8Array(32).fill(0x66)));
    const seed = deriveMlDsaSeed(bob.root);
    const pair = hybridSign(sodium, bob.signing.privateKey, seed, accountPqKeysStatement(BOB, bob.sharing, otherKem, mlDsaPublicKey(seed)));
    await expect(crypto.pinUserMldsaKey(BOB, { ...s, kemPubkeyHex: hex(otherKem), pqKeysSignatureHex: hex(pair.ed25519), pqKeysMldsaSignatureHex: hex(pair.mldsa) }))
      .resolves.toBe('Changed');
    expect(crypto.getPinnedUserKemKey(BOB)).toBe(s.kemPubkeyHex);
    expect(crypto.kemIsThePinnedOne(BOB, s.kemPubkeyHex)).toBe(true);
    expect(crypto.kemIsThePinnedOne(BOB, hex(otherKem))).toBe(false);
    // Through a reload it stays.
    crypto.loadPinnedKeysFromStorage(OTHER);
    crypto.loadPinnedKeysFromStorage(ME);
    expect(crypto.getPinnedUserKemKey(BOB)).toBe(s.kemPubkeyHex);
  });

  it('goes with an approved key change, and a contact with none pinned has none', async () => {
    const bob = identity(9);
    const s = served(bob);
    expect(crypto.getPinnedUserKemKey(BOB)).toBeNull();
    crypto.pinUserKeys(BOB, s.sharingPubkeyHex, s.signingPubkeyHex);
    expect(crypto.kemIsThePinnedOne(BOB, s.kemPubkeyHex), 'none pinned: the KEM statement decides').toBe(true);
    await crypto.pinUserMldsaKey(BOB, s);
    crypto.approveUserKeyChange(BOB, 'aa'.repeat(32), 'bb'.repeat(32));
    expect(crypto.getPinnedUserKemKey(BOB)).toBeNull();
  });
});
