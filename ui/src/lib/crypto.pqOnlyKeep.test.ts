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

// A contact's post-quantum-only statement is kept only after it verifies under the keys this
// browser pinned for them, all four; what is kept is that identity, apart from the pins, and it
// stays through everything that rewrites the pins. The account's own statement is verified under
// the keys the page holds itself. The writers' rule (lib/pqWriters) acts on it. Track web and the
// SDK keep statements the same way.

import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import sodiumInit from 'libsodium-wrappers';
import {
  accountPqKeysStatement, accountPqOnlyStatement, deriveMlDsaSeed, hybridSign, mlDsaPublicKey, type PqOnlyProduct,
} from './pqSign';
import { deriveXWingSeed, xwingPublicKey } from './pqSeal';
import { keptKey } from './pqOnlyKept';

let sodium: typeof sodiumInit;
beforeAll(async () => {
  await sodiumInit.ready;
  sodium = sodiumInit;
});

let backing: Map<string, string>;
function memoryStorage(m = new Map<string, string>()): Storage {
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
const b64 = (b: Uint8Array) => sodium.to_base64(b, sodium.base64_variants.ORIGINAL);

let crypto: typeof import('./crypto');
beforeEach(async () => {
  backing = new Map();
  vi.stubGlobal('sessionStorage', memoryStorage());
  vi.stubGlobal('localStorage', memoryStorage(backing));
  vi.resetModules();
  crypto = await import('./crypto');
  await crypto.initCrypto();
  crypto.loadPinnedKeysFromStorage(ME);
});
afterEach(() => vi.unstubAllGlobals());

/** An identity: sharing key, signing key pair, post-quantum root. */
function identity(rootByte: number) {
  return { sharing: sodium.crypto_box_keypair(), signing: sodium.crypto_sign_keypair(), root: new Uint8Array(32).fill(rootByte) };
}
type Identity = ReturnType<typeof identity>;
const kemOf = (who: Identity) => xwingPublicKey(sodium, deriveXWingSeed(who.root));
const mldsaOf = (who: Identity) => mlDsaPublicKey(deriveMlDsaSeed(who.root));

/** The account's key statement as auth serves it for `userId`. */
function keyStatement(userId: string, who: Identity) {
  const pair = hybridSign(sodium, who.signing.privateKey, deriveMlDsaSeed(who.root),
    accountPqKeysStatement(userId, who.sharing.publicKey, kemOf(who), mldsaOf(who)));
  return {
    sharingPubkeyHex: hex(who.sharing.publicKey), signingPubkeyHex: hex(who.signing.publicKey), kemPubkeyHex: hex(kemOf(who)),
    mldsaPubkeyHex: hex(mldsaOf(who)), pqKeysSignatureHex: hex(pair.ed25519), pqKeysMldsaSignatureHex: hex(pair.mldsa),
  };
}

/** `who`'s post-quantum-only statement for `product` as account `userId`, both halves. */
function statement(userId: string, who: Identity, product: PqOnlyProduct = 'note') {
  return hybridSign(sodium, who.signing.privateKey, deriveMlDsaSeed(who.root),
    accountPqOnlyStatement(product, userId, who.sharing.publicKey, kemOf(who), mldsaOf(who)));
}
const servedHex = (pair: { ed25519: Uint8Array; mldsa: Uint8Array }) => ({ signatureHex: hex(pair.ed25519), mldsaSignatureHex: hex(pair.mldsa) });
const servedB64 = (pair: { ed25519: Uint8Array; mldsa: Uint8Array }) => ({ signatureB64: b64(pair.ed25519), mldsaSignatureB64: b64(pair.mldsa) });

/** Pins Bob's classical keys and, beside them, his ML-DSA and X-Wing keys. */
async function pinWhole(bob: Identity) {
  const keys = keyStatement(BOB, bob);
  crypto.pinUserKeys(BOB, keys.sharingPubkeyHex, keys.signingPubkeyHex);
  await crypto.pinUserMldsaKey(BOB, keys);
}

describe("a contact's post-quantum-only statement, kept", () => {
  it('is kept once it verifies under the four keys pinned for them, with those keys', async () => {
    const bob = identity(9);
    expect(crypto.contactPqOnly(BOB)).toEqual({ state: 'none' });
    await pinWhole(bob);
    expect(crypto.contactPqOnly(BOB)).toEqual({ state: 'none' });

    await expect(crypto.keepContactPqOnly(BOB, servedHex(statement(BOB, bob)))).resolves.toBe('kept');
    const kept = crypto.contactPqOnly(BOB);
    expect(kept.state).toBe('kept');
    expect(kept.state === 'kept' && kept.identity).toMatchObject({
      sharingPubkeyHex: hex(bob.sharing.publicKey), kemPubkeyHex: hex(kemOf(bob)), mldsaPubkeyHex: hex(mldsaOf(bob)),
    });
    expect(backing.has(keptKey(ME, BOB, hex(bob.signing.publicKey))!)).toBe(true);
    await expect(crypto.keepContactPqOnly(BOB, servedHex(statement(BOB, bob)))).resolves.toBe('already');
  });

  it('is not kept without the pins: no pin, or classical keys only', async () => {
    const bob = identity(9);
    const said = servedHex(statement(BOB, bob));
    await expect(crypto.keepContactPqOnly(BOB, said)).resolves.toBe('not-pinned');
    const keys = keyStatement(BOB, bob);
    crypto.pinUserKeys(BOB, keys.sharingPubkeyHex, keys.signingPubkeyHex);
    await expect(crypto.keepContactPqOnly(BOB, said), 'no ML-DSA key pinned yet').resolves.toBe('not-pinned');
    expect(backing.has(keptKey(ME, BOB, hex(bob.signing.publicKey))!)).toBe(false);
    await crypto.pinUserMldsaKey(BOB, keys);
    await expect(crypto.keepContactPqOnly(BOB, said)).resolves.toBe('kept');
  });

  it('is not kept unless it is THEIR statement for Note: another product, account, identity, or a spoilt half', async () => {
    const bob = identity(9);
    await pinWhole(bob);
    const refused = async (pair: { ed25519: Uint8Array; mldsa: Uint8Array }, why: string) => {
      await expect(crypto.keepContactPqOnly(BOB, servedHex(pair)), why).resolves.toBe('not-verified');
    };
    await refused(statement(BOB, bob, 'track'), "Track's statement");
    await refused(statement(ME, bob), 'signed as another account');
    await refused(statement(BOB, identity(10)), 'another identity');
    await refused(statement(BOB, { ...bob, root: new Uint8Array(32).fill(11) }), 'other post-quantum keys under the pinned signing key');
    const good = statement(BOB, bob);
    await refused({ ed25519: good.ed25519, mldsa: good.mldsa.map((b, i) => (i === 7 ? b ^ 1 : b)) }, 'ML-DSA half spoilt');
    await refused({ ed25519: good.ed25519.map((b, i) => (i === 7 ? b ^ 1 : b)), mldsa: good.mldsa }, 'Ed25519 half spoilt');
    await refused({ ed25519: good.ed25519, mldsa: new Uint8Array(0) }, 'the Ed25519 half alone');
    await expect(crypto.keepContactPqOnly(BOB, { signatureHex: 'zz', mldsaSignatureHex: hex(good.mldsa) })).resolves.toBe('not-verified');
    const keys = keyStatement(BOB, bob);
    await expect(crypto.keepContactPqOnly(BOB, { signatureHex: keys.pqKeysSignatureHex, mldsaSignatureHex: keys.pqKeysMldsaSignatureHex }))
      .resolves.toBe('not-verified');
    expect(crypto.contactPqOnly(BOB)).toEqual({ state: 'none' });
    expect([...backing.keys()].filter((k) => k.startsWith('pingolin_note_pq_only.'))).toEqual([]);
  });

  it('stays through a reload and through a pin blob that lost the post-quantum keys; another account has kept nothing', async () => {
    const bob = identity(9);
    await pinWhole(bob);
    await expect(crypto.keepContactPqOnly(BOB, servedHex(statement(BOB, bob)))).resolves.toBe('kept');

    // An older copy of the pins, written whole over the stored blob.
    const pinsKey = [...backing.keys()].find((k) => k.startsWith('pingolin_note_pinned_keys.'))!;
    const stale = JSON.parse(backing.get(pinsKey)!);
    for (const record of Object.values(stale) as Array<Record<string, unknown>>) {
      delete record.mldsaPubkeyHex;
      delete record.kemPubkeyHex;
    }
    backing.set(pinsKey, JSON.stringify(stale));
    crypto.loadPinnedKeysFromStorage(OTHER);
    crypto.loadPinnedKeysFromStorage(ME);
    expect(crypto.getPinnedUserMldsaKey(BOB), 'the pin lost its ML-DSA key').toBeNull();
    expect(crypto.contactPqOnly(BOB).state, 'the kept fact did not go with it').toBe('kept');

    crypto.loadPinnedKeysFromStorage(OTHER);
    const keys = keyStatement(BOB, bob);
    crypto.pinUserKeys(BOB, keys.sharingPubkeyHex, keys.signingPubkeyHex);
    expect(crypto.contactPqOnly(BOB)).toEqual({ state: 'none' });
  });

  it('goes only with the identity: after an approved key change the new keys have made no statement, and the old entry is not removed', async () => {
    const bob = identity(9);
    await pinWhole(bob);
    await expect(crypto.keepContactPqOnly(BOB, servedHex(statement(BOB, bob)))).resolves.toBe('kept');
    const oldEntry = keptKey(ME, BOB, hex(bob.signing.publicKey))!;

    const next = identity(12);
    crypto.approveUserKeyChange(BOB, hex(next.sharing.publicKey), hex(next.signing.publicKey));
    expect(crypto.contactPqOnly(BOB)).toEqual({ state: 'none' });
    expect(backing.has(oldEntry), 'nothing removes a kept entry').toBe(true);
    await crypto.pinUserMldsaKey(BOB, keyStatement(BOB, next));
    await expect(crypto.keepContactPqOnly(BOB, servedHex(statement(BOB, bob)))).resolves.toBe('not-verified');
    await expect(crypto.keepContactPqOnly(BOB, servedHex(statement(BOB, next)))).resolves.toBe('kept');
    expect(crypto.contactPqOnly(BOB).state).toBe('kept');
  });

  it('an entry that does not read is unreadable, never none, and a statement served again does not write over it', async () => {
    const bob = identity(9);
    await pinWhole(bob);
    backing.set(keptKey(ME, BOB, hex(bob.signing.publicKey))!, '{"half":"an entry"');
    expect(crypto.contactPqOnly(BOB)).toEqual({ state: 'unreadable' });
    await expect(crypto.keepContactPqOnly(BOB, servedHex(statement(BOB, bob)))).resolves.toBe('unreadable');
    expect(backing.get(keptKey(ME, BOB, hex(bob.signing.publicKey))!)).toBe('{"half":"an entry"');
  });
});

describe("the account's own statement, kept", () => {
  /** Signs this tab in with `me`'s keys from a client-key blob, its post-quantum root included or not. */
  async function signIn(me: Identity, withRoot: boolean) {
    const clientKey = sodium.randombytes_buf(32);
    const seal = (plain: Uint8Array) => {
      const nonce = sodium.randombytes_buf(24);
      return { ct: b64(sodium.crypto_secretbox_easy(plain, nonce, clientKey)), nonce: b64(nonce) };
    };
    const priv = seal(me.sharing.privateKey);
    const sign = seal(me.signing.privateKey.subarray(0, 32));
    const root = seal(me.root);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      success: true,
      data: {
        client_key: null,
        encrypted_private_key: priv.ct, encrypted_private_key_nonce: priv.nonce,
        encrypted_signing_private_key: sign.ct, encrypted_signing_private_key_nonce: sign.nonce,
        ...(withRoot ? { encrypted_pq_root: root.ct, encrypted_pq_root_nonce: root.nonce } : {}),
      },
    }), { status: 200, headers: { 'content-type': 'application/json' } })));
    crypto.expectAccount(crypto.accountKeysFrom(ME, b64(me.sharing.publicKey), b64(me.signing.publicKey), null));
    expect((await crypto.restoreFromClientKey('/api/v1', b64(clientKey))).ok).toBe(true);
    crypto.loadPinnedKeysFromStorage(ME);
  }

  it('is verified under the keys this page holds itself, and kept under its own signing key', async () => {
    const me = identity(1);
    expect(crypto.ownPqOnly(ME), 'no signing key loaded: cannot say').toEqual({ state: 'unreadable' });
    await signIn(me, true);
    expect(crypto.hasPqRoot()).toBe(true);
    expect(crypto.ownPqOnly(ME)).toEqual({ state: 'none' });

    await expect(crypto.keepOwnPqOnly(ME, servedB64(statement(ME, me, 'track')))).resolves.toBe('not-verified');
    await expect(crypto.keepOwnPqOnly(ME, servedB64(statement(BOB, me)))).resolves.toBe('not-verified');
    await expect(crypto.keepOwnPqOnly(ME, servedB64(statement(ME, identity(2))))).resolves.toBe('not-verified');
    await expect(crypto.keepOwnPqOnly(ME, servedB64(statement(ME, { ...me, root: new Uint8Array(32).fill(3) })))).resolves.toBe('not-verified');
    await expect(crypto.keepOwnPqOnly(ME, { signatureB64: '!!', mldsaSignatureB64: '!!' })).resolves.toBe('not-verified');
    expect(crypto.ownPqOnly(ME)).toEqual({ state: 'none' });

    await expect(crypto.keepOwnPqOnly(ME, servedB64(statement(ME, me)))).resolves.toBe('kept');
    const kept = crypto.ownPqOnly(ME);
    expect(kept.state === 'kept' && kept.identity).toMatchObject({
      sharingPubkeyHex: hex(me.sharing.publicKey), kemPubkeyHex: hex(kemOf(me)), mldsaPubkeyHex: hex(mldsaOf(me)),
    });
    await expect(crypto.keepOwnPqOnly(ME, servedB64(statement(ME, me)))).resolves.toBe('already');
  });

  it('nothing is verified, and nothing kept, on a page that holds no root', async () => {
    const me = identity(1);
    await signIn(me, false);
    expect(crypto.hasPqRoot()).toBe(false);
    await expect(crypto.keepOwnPqOnly(ME, servedB64(statement(ME, me)))).resolves.toBe('not-pinned');
    expect(crypto.ownPqOnly(ME)).toEqual({ state: 'none' });
    await expect(crypto.keepOwnPqOnly('not-an-id', servedB64(statement(ME, me)))).resolves.toBe('not-pinned');
  });
});
