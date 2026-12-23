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

// Post-quantum writer: sealShareContentKey seals a share's content key to the recipient's X-Wing
// key only when their account statement over it verifies under the keys this browser pinned for
// them, and signs it with the local signing key.

import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import sodiumInit from 'libsodium-wrappers';
import {
  accountKemKeyStatement, deriveXWingSeed, noteContentKeyAad, noteShareXWingSignatureDigest, openFromXWing,
  xwingPublicKey, NOTE_CONTENT_KEY_XWING_CONTEXT,
} from './pqSeal';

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
const BOB = '11111111-2222-4333-8444-555555555555';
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

/** Signs this tab in (its keys from a client-key blob), so it holds a local signing key. */
async function signIn() {
  const sharing = sodium.crypto_box_keypair();
  const signing = sodium.crypto_sign_keypair();
  const clientKey = sodium.randombytes_buf(32);
  const seal = (plain: Uint8Array) => {
    const nonce = sodium.randombytes_buf(24);
    return { ct: b64(sodium.crypto_secretbox_easy(plain, nonce, clientKey)), nonce: b64(nonce) };
  };
  const priv = seal(sharing.privateKey);
  const sign = seal(signing.privateKey.subarray(0, 32));
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
    success: true,
    data: {
      client_key: null,
      encrypted_private_key: priv.ct, encrypted_private_key_nonce: priv.nonce,
      encrypted_signing_private_key: sign.ct, encrypted_signing_private_key_nonce: sign.nonce,
    },
  }), { status: 200, headers: { 'content-type': 'application/json' } })));
  crypto.expectAccount(crypto.accountKeysFrom(ME, b64(sharing.publicKey), b64(signing.publicKey), null));
  expect((await crypto.restoreFromClientKey('/api/v1', b64(clientKey))).ok).toBe(true);
  crypto.loadPinnedKeysFromStorage(ME);
  return { signingPublic: signing.publicKey };
}

/** Bob, pinned here; his root's X-Wing key and his statement over it (or one another key signed). */
function bob(pin = true, statementBy?: { privateKey: Uint8Array }) {
  const sharing = sodium.crypto_box_keypair();
  const signing = sodium.crypto_sign_keypair();
  const root = sodium.randombytes_buf(32);
  const kem = xwingPublicKey(sodium, deriveXWingSeed(root));
  const statement = sodium.crypto_sign_detached(accountKemKeyStatement(BOB, sharing.publicKey, kem), (statementBy ?? signing).privateKey);
  if (pin) crypto.pinUserKeys(BOB, sodium.to_hex(sharing.publicKey), sodium.to_hex(signing.publicKey));
  return { root, kem, statement };
}

function seal(b: ReturnType<typeof bob>, contentKey: Uint8Array) {
  return crypto.sealShareContentKey({
    contentKey, itemId: ITEM, generation: 3, senderUserId: ME, recipientUserId: BOB,
    recipientKemHex: sodium.to_hex(b.kem), kemStatementSignatureHex: sodium.to_hex(b.statement),
  });
}

describe('sealing a share\'s content key to the recipient', () => {
  it('opens with the recipient\'s root to the content key, signed by this account', async () => {
    const me = await signIn();
    const b = bob();
    const contentKey = sodium.randombytes_buf(32);
    const sealed = seal(b, contentKey);
    expect(sealed).not.toBeNull();
    const sealBytes = sodium.from_base64(sealed!.pqWrappedKeyB64, sodium.base64_variants.ORIGINAL);
    expect(sealBytes.length).toBe(1193);
    const opened = openFromXWing(sodium, deriveXWingSeed(b.root), sealBytes, NOTE_CONTENT_KEY_XWING_CONTEXT,
      noteContentKeyAad(bytesOf(ITEM), 3, bytesOf(BOB)));
    expect(sodium.to_hex(opened!)).toBe(sodium.to_hex(contentKey));
    const digest = noteShareXWingSignatureDigest(bytesOf(ME), bytesOf(BOB), bytesOf(ITEM), 3, sealBytes, b.kem);
    expect(sodium.crypto_sign_verify_detached(sodium.from_hex(sealed!.pqWrapSignatureHex), digest, me.signingPublic)).toBe(true);
  });

  it('is refused for a key the pinned signer did not sign, an unpinned recipient, or no signing key here', async () => {
    const contentKey = sodium.randombytes_buf(32);
    expect(seal(bob(), contentKey)).toBeNull();
    await signIn();
    expect(seal(bob(true, sodium.crypto_sign_keypair()), contentKey)).toBeNull();
    expect(seal(bob(false), contentKey)).toBeNull();
    expect(seal(bob(), sodium.randombytes_buf(31))).toBeNull();
  });
});
