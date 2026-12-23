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

// Post-quantum: the account's root reaches this tab in the client-key blob, and
// the vault key v2 derived from it opens what a newer client of the account
// wrote, as the key in use.

import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import sodiumInit from 'libsodium-wrappers';
import { blake3 } from '@noble/hashes/blake3';
import { deriveXWingSeed, xwingPublicKey } from './pqSeal';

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
const ACCOUNT = '6f1c2a54-3b7e-4d2a-9c11-0a8b7e6d5c4f';

let crypto: typeof import('./crypto');
let session: Storage;

beforeEach(async () => {
  session = memoryStorage();
  vi.stubGlobal('sessionStorage', session);
  vi.stubGlobal('localStorage', memoryStorage());
  vi.resetModules();
  crypto = await import('./crypto');
  await crypto.initCrypto();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** An account, its root, and the blob the account site writes for a browser. */
function account(opts: { sealRoot?: boolean; publishedRoot?: Uint8Array | null; root?: Uint8Array } = {}) {
  const sharing = sodium.crypto_box_keypair();
  const signing = sodium.crypto_sign_keypair();
  const root = opts.root ?? sodium.randombytes_buf(32);
  const kemOf = (r: Uint8Array) => xwingPublicKey(sodium, deriveXWingSeed(r));
  const published = opts.publishedRoot === undefined ? root : opts.publishedRoot;
  const clientKey = sodium.randombytes_buf(32);
  const seal = (plain: Uint8Array) => {
    const nonce = sodium.randombytes_buf(24);
    return { ct: b64(sodium.crypto_secretbox_easy(plain, nonce, clientKey)), nonce: b64(nonce) };
  };
  const priv = seal(sharing.privateKey);
  const sign = seal(signing.privateKey.subarray(0, 32));
  const pq = seal(root);
  const data: Record<string, unknown> = {
    client_key: null,
    encrypted_private_key: priv.ct,
    encrypted_private_key_nonce: priv.nonce,
    encrypted_signing_private_key: sign.ct,
    encrypted_signing_private_key_nonce: sign.nonce,
  };
  if (opts.sealRoot !== false) {
    data.encrypted_pq_root = pq.ct;
    data.encrypted_pq_root_nonce = pq.nonce;
  }
  vi.stubGlobal('fetch', vi.fn(async () =>
    new Response(JSON.stringify({ success: true, data }), { status: 200, headers: { 'content-type': 'application/json' } })));
  crypto.expectAccount(crypto.accountKeysFrom(
    ACCOUNT, b64(sharing.publicKey), b64(signing.publicKey), published ? b64(kemOf(published)) : null,
  ));
  const v2 = blake3(root, { context: 'pingolin.note.vault.v2', dkLen: 32 });
  return { clientKey, root, v2 };
}

/** A content key wrapped under `key`, as wrapContentKeyWithVault writes it. */
function wrapUnder(key: Uint8Array) {
  const contentKey = sodium.randombytes_buf(32);
  const nonce = sodium.randombytes_buf(24);
  return { contentKey, wrapped: b64(sodium.crypto_secretbox_easy(contentKey, nonce, key)), nonce: b64(nonce) };
}

describe('vault key v2', () => {
  it('is the derivation the SDK pins (mobile-sdk the_pq_root_round_trips_and_derives_note_vault_v2)', () => {
    const v2 = blake3(new Uint8Array(32).fill(7), { context: crypto.VAULT_V2_CONTEXT, dkLen: 32 });
    expect(Buffer.from(v2).toString('hex')).toBe('5d806574b5388d6b554acdd060bb0d908ec1a9e38bb85aaf018080a964e2af99');
  });
});

describe('the post-quantum root in the client-key blob', () => {
  it('is taken when its X-Wing key is the published one, and v2 opens as the key in use', async () => {
    const a = account();
    expect((await crypto.restoreFromClientKey('/api/v1', b64(a.clientKey))).ok).toBe(true);
    expect(crypto.hasPqRoot()).toBe(true);

    const w = wrapUnder(a.v2);
    expect(crypto.unwrapContentKeyWithVault(w.wrapped, w.nonce)).toEqual(w.contentKey);
    expect(crypto.vaultKeyThatOpens(w.wrapped, w.nonce)).toBe('current');

    const nonce = sodium.randombytes_buf(24);
    const sealed = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt('{"a":1}', null, null, nonce, a.v2);
    expect(crypto.decryptNote({ nonce: b64(nonce), ciphertext: b64(sealed) })).toBe('{"a":1}');
  });

  it('is taken unchecked while no key is published', async () => {
    const a = account({ publishedRoot: null });
    expect((await crypto.restoreFromClientKey('/api/v1', b64(a.clientKey))).ok).toBe(true);
    expect(crypto.hasPqRoot()).toBe(true);
  });

  it('is refused when the published key is another root\'s, and the sign-in still works', async () => {
    const a = account({ publishedRoot: sodium.randombytes_buf(32) });
    expect((await crypto.restoreFromClientKey('/api/v1', b64(a.clientKey))).ok).toBe(true);
    expect(crypto.hasPqRoot()).toBe(false);
    const w = wrapUnder(a.v2);
    expect(crypto.unwrapContentKeyWithVault(w.wrapped, w.nonce)).toBeNull();
    expect(crypto.vaultKeyThatOpens(w.wrapped, w.nonce)).toBeNull();
  });

  it('is absent from a blob written before the account site sealed it', async () => {
    const a = account({ sealRoot: false });
    expect((await crypto.restoreFromClientKey('/api/v1', b64(a.clientKey))).ok).toBe(true);
    expect(crypto.hasPqRoot()).toBe(false);
  });

  it('survives a reload of the tab and goes with the keys', async () => {
    const a = account();
    await crypto.restoreFromClientKey('/api/v1', b64(a.clientKey));
    expect(session.getItem('pingolin_note_pq_root')).toBe(b64(a.root));

    // A reload: a fresh module over the same sessionStorage.
    const expected = crypto.expectedAccount();
    vi.resetModules();
    crypto = await import('./crypto');
    await crypto.initCrypto();
    crypto.expectAccount(expected);
    expect(crypto.restoreFromSession()).toBe(true);
    expect(crypto.hasPqRoot()).toBe(true);
    const w = wrapUnder(a.v2);
    expect(crypto.unwrapContentKeyWithVault(w.wrapped, w.nonce)).toEqual(w.contentKey);

    crypto.clearKeys();
    expect(crypto.hasPqRoot()).toBe(false);
    expect(session.getItem('pingolin_note_pq_root')).toBeNull();
  });

  it('leaves the vault key in use first: v1 still opens and still writes', async () => {
    const a = account();
    await crypto.restoreFromClientKey('/api/v1', b64(a.clientKey));
    const written = crypto.wrapContentKeyWithVault(sodium.randombytes_buf(32));
    // Not under v2: nothing here writes under it yet.
    expect(() => sodium.crypto_secretbox_open_easy(
      sodium.from_base64(written.wrappedKey, sodium.base64_variants.ORIGINAL),
      sodium.from_base64(written.nonce, sodium.base64_variants.ORIGINAL),
      a.v2,
    )).toThrow();
    expect(crypto.vaultKeyThatOpens(written.wrappedKey, written.nonce)).toBe('current');
  });
});

describe('vault key v2, the writer (step 2)', () => {
  const ORIGINAL = () => sodium.base64_variants.ORIGINAL;
  const opens = (w: { wrappedKey: string; nonce: string }, key: Uint8Array) => {
    try {
      return sodium.crypto_secretbox_open_easy(sodium.from_base64(w.wrappedKey, ORIGINAL()), sodium.from_base64(w.nonce, ORIGINAL()), key);
    } catch {
      return null;
    }
  };
  const unseals = (e: { nonce: string; ciphertext: string }, key: Uint8Array) => {
    try {
      return sodium.to_string(sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
        null, sodium.from_base64(e.ciphertext, ORIGINAL()), null, sodium.from_base64(e.nonce, ORIGINAL()), key));
    } catch {
      return null;
    }
  };

  it('wraps and seals under v1 while the gate says no, and under v2 once it says yes', async () => {
    const a = account();
    await crypto.restoreFromClientKey('/api/v1', b64(a.clientKey));
    const v1 = crypto.getVaultKey()!;
    const contentKey = sodium.randombytes_buf(32);

    const before = crypto.wrapContentKeyWithVault(contentKey);
    expect(opens(before, v1)).toEqual(contentKey);
    expect(opens(before, a.v2)).toBeNull();
    expect(unseals(crypto.encryptNote('{"n":1}'), v1)).toBe('{"n":1}');

    crypto.setVaultV2WriteGate(() => true);
    const after = crypto.wrapContentKeyWithVault(contentKey);
    expect(opens(after, a.v2)).toEqual(contentKey);
    expect(opens(after, v1)).toBeNull();
    const sealed = crypto.encryptNote('{"n":2}');
    expect(unseals(sealed, a.v2)).toBe('{"n":2}');
    expect(unseals(sealed, v1)).toBeNull();
    // What is written under v2 reads back on the same paths as v1's.
    expect(crypto.unwrapContentKeyWithVault(after.wrappedKey, after.nonce)).toEqual(contentKey);
    expect(crypto.vaultKeyThatOpens(after.wrappedKey, after.nonce)).toBe('current');
    expect(crypto.decryptNote(sealed)).toBe('{"n":2}');
  });

  it('a page that holds no v2 keeps writing v1, whatever the gate says', async () => {
    const a = account({ sealRoot: false });
    await crypto.restoreFromClientKey('/api/v1', b64(a.clientKey));
    crypto.setVaultV2WriteGate(() => true);
    const contentKey = sodium.randombytes_buf(32);
    expect(opens(crypto.wrapContentKeyWithVault(contentKey), crypto.getVaultKey()!)).toEqual(contentKey);
  });
});

describe('which vault key a wrap is under (the re-key pass)', () => {
  it('tells v1 from v2, and is null for anyone else\'s', async () => {
    const a = account();
    await crypto.restoreFromClientKey('/api/v1', b64(a.clientKey));
    const v1 = wrapUnder(crypto.getVaultKey()!);
    const v2 = wrapUnder(a.v2);
    const other = wrapUnder(sodium.randombytes_buf(32));
    expect(crypto.vaultWrapVersion(v1.wrapped, v1.nonce)).toBe('v1');
    expect(crypto.vaultWrapVersion(v2.wrapped, v2.nonce)).toBe('v2');
    expect(crypto.vaultWrapVersion(other.wrapped, other.nonce)).toBeNull();
  });
});


describe('which vault key a sealed item is under (the notebook list)', () => {
  it('tells v1 from v2, and is null for anyone else\'s', async () => {
    const a = account();
    await crypto.restoreFromClientKey('/api/v1', b64(a.clientKey));
    const v1 = crypto.encryptNote('{"list":1}');
    crypto.setVaultV2WriteGate(() => true);
    const v2 = crypto.encryptNote('{"list":2}');
    expect(crypto.sealedVaultVersion(v1)).toBe('v1');
    expect(crypto.sealedVaultVersion(v2)).toBe('v2');
    const nonce = sodium.randombytes_buf(24);
    const other = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt('{}', null, null, nonce, sodium.randombytes_buf(32));
    expect(crypto.sealedVaultVersion({ nonce: b64(nonce), ciphertext: b64(other) })).toBeNull();
  });
});

describe("an earlier identity's root, sealed under this account's root (the plan's vector)", () => {
  const hex = (s: string) => Uint8Array.from(s.match(/../g)!.map((b) => parseInt(b, 16)));
  const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  const SEALED = 'bf3ca2c92780ad960da6e5a51f9ea8e5420848797d1a0756059621d38cf9b18a367821f6eb20f8c9937f1ea4cc496596';
  const EARLIER_V2 = '37f66262b944eaa0e770996c2f3f1196ceec700fb8723cd9b1e80c3c517f51d2';
  const sealed = () => ({ nonce: b64(new Uint8Array(24).fill(0x33)), ciphertext: b64(hex(SEALED)) });

  it('gives the earlier identity\'s vault key v2 under the root 32 x 0x11', async () => {
    const a = account({ root: new Uint8Array(32).fill(0x11) });
    await crypto.restoreFromClientKey('/api/v1', b64(a.clientKey));
    expect(crypto.hasPqRoot()).toBe(true);
    expect(crypto.earlierVaultKeysV2([sealed(), sealed()]).map(toHex)).toEqual([EARLIER_V2]);
  });

  it('opens nothing under another root, or with no root', async () => {
    const a = account();
    await crypto.restoreFromClientKey('/api/v1', b64(a.clientKey));
    expect(crypto.earlierVaultKeysV2([sealed()])).toEqual([]);
    const b = account({ sealRoot: false });
    await crypto.restoreFromClientKey('/api/v1', b64(b.clientKey));
    expect(crypto.hasPqRoot()).toBe(false);
    expect(crypto.earlierVaultKeysV2([sealed()])).toEqual([]);
  });
});

describe('the vault key a store on this device seals under', () => {
  it('is v1 until new writes go under v2, then v2 with v1 still opening', async () => {
    const a = account();
    await crypto.restoreFromClientKey('/api/v1', b64(a.clientKey));
    const v1 = crypto.getVaultKey()!;
    const before = crypto.localStoreVaultKeys()!;
    expect(b64(before.seal)).toBe(b64(v1));
    expect(before.alsoOpens.map(b64)).toEqual([b64(a.v2)]);
    crypto.setVaultV2WriteGate(() => true);
    const after = crypto.localStoreVaultKeys()!;
    expect(b64(after.seal)).toBe(b64(a.v2));
    expect(after.alsoOpens.map(b64)).toEqual([b64(v1)]);
  });

  it('is v1 alone without the root', async () => {
    const a = account({ sealRoot: false });
    await crypto.restoreFromClientKey('/api/v1', b64(a.clientKey));
    crypto.setVaultV2WriteGate(() => true);
    const keys = crypto.localStoreVaultKeys()!;
    expect(b64(keys.seal)).toBe(b64(crypto.getVaultKey()!));
    expect(keys.alsoOpens).toEqual([]);
  });
});

