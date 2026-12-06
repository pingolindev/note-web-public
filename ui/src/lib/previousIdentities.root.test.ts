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
 * An earlier identity's root. After an email reset and a restore the
 * account site seals each earlier identity's root under a key from this
 * account's current root; the page derives that identity's vault key
 * v2 from it and tries it with the other earlier vault keys. Without
 * it, what an identity wrote under v2 stayed closed after the restore:
 * its private key gives v1 only.
 */
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import sodiumInit from 'libsodium-wrappers';
import { blake3 } from '@noble/hashes/blake3';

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
const vaultOf = (priv: Uint8Array) =>
  sodium.crypto_generichash(32, priv, sodium.from_string('pingolin-note-vault'));
const v2Of = (root: Uint8Array) => blake3(root, { context: 'pingolin.note.vault.v2', dkLen: 32 });

/** Sealed as the account site seals it at a restore: under the current root's wrap. */
function sealRoot(earlierRoot: Uint8Array, currentRoot: Uint8Array) {
  const wrap = blake3(currentRoot, { context: 'pingolin.account.previous_identity_wrap.v1', dkLen: 32 });
  const nonce = sodium.randombytes_buf(24);
  return { nonce: b64(nonce), ciphertext: b64(sodium.crypto_secretbox_easy(earlierRoot, nonce, wrap)) };
}

/** The private key's seal, under the X25519-derived wrap (v1). */
function sealPriv(earlierPriv: Uint8Array, currentPriv: Uint8Array) {
  const wrap = sodium.crypto_generichash(32, currentPriv, sodium.from_string('pingolin.previous-identity'));
  const nonce = sodium.randombytes_buf(24);
  return { nonce: b64(nonce), ciphertext: b64(sodium.crypto_secretbox_easy(earlierPriv, nonce, wrap)) };
}

/** A content key wrapped under `vault`. */
function wrapUnder(vault: Uint8Array, contentKey: Uint8Array) {
  const nonce = sodium.randombytes_buf(24);
  return { wrappedKey: b64(sodium.crypto_secretbox_easy(contentKey, nonce, vault)), nonce: b64(nonce) };
}

let crypto: typeof import('./crypto');
let prev: typeof import('./previousIdentities');
let current: { privateKey: Uint8Array; publicKey: Uint8Array };
let currentRoot: Uint8Array;

/** A page signed in as the current identity, holding its root unless `withRoot` is false. */
async function load(withRoot = true) {
  vi.stubGlobal('sessionStorage', memoryStorage());
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('window', {});
  vi.resetModules();
  crypto = await import('./crypto');
  prev = await import('./previousIdentities');
  await crypto.initCrypto();
  current = sodium.crypto_box_keypair();
  currentRoot = sodium.randombytes_buf(32);
  sessionStorage.setItem('pingolin_note_session_key', b64(vaultOf(current.privateKey)));
  sessionStorage.setItem('pingolin_note_sharing_priv', b64(current.privateKey));
  sessionStorage.setItem('pingolin_note_sharing_pub', b64(current.publicKey));
  if (withRoot) sessionStorage.setItem('pingolin_note_pq_root', b64(currentRoot));
  crypto.expectAccount(crypto.accountKeysFrom('aaaaaaaa-0000-4000-8000-0000000000aa', b64(current.publicKey)));
  expect(crypto.restoreFromSession()).toBe(true);
  expect(crypto.hasPqRoot()).toBe(withRoot);
}

type Earlier = { priv: Uint8Array; root?: Uint8Array; rootSealedUnder?: Uint8Array };
function serve(identities: Earlier[]) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
    success: true,
    data: {
      identities: identities.map((e, i) => ({
        key_version: i + 1,
        app_sealed_private_key: sealPriv(e.priv, current.privateKey),
        ...(e.root ? { app_sealed_pq_root: sealRoot(e.root, e.rootSealedUnder ?? currentRoot) } : {}),
      })),
    },
  }), { status: 200 })));
}

afterEach(() => vi.unstubAllGlobals());

describe("an earlier identity's root", () => {
  it('opens what that identity wrote under vault key v2, as recovered', async () => {
    await load();
    const earlier = { priv: sodium.crypto_box_keypair().privateKey, root: sodium.randombytes_buf(32) };
    const contentKey = sodium.randombytes_buf(32);
    const underV2 = wrapUnder(v2Of(earlier.root), contentKey);
    const underV1 = wrapUnder(vaultOf(earlier.priv), contentKey);
    expect(crypto.unwrapContentKeyWithVault(underV2.wrappedKey, underV2.nonce)).toBeNull();

    serve([earlier]);
    // Two keys held for one identity: its v1 (private key) and its v2 (root).
    expect(await prev.ensurePreviousIdentities('/api/v1')).toBe(2);
    expect(crypto.unwrapContentKeyWithVault(underV2.wrappedKey, underV2.nonce)).toEqual(contentKey);
    expect(crypto.vaultKeyThatOpens(underV2.wrappedKey, underV2.nonce)).toBe('recovered');
    expect(crypto.unwrapContentKeyWithVault(underV1.wrappedKey, underV1.nonce)).toEqual(contentKey);
  });

  it('a root sealed under another root (a reset since) opens nothing; the private key still does', async () => {
    await load();
    const earlier = { priv: sodium.crypto_box_keypair().privateKey, root: sodium.randombytes_buf(32), rootSealedUnder: sodium.randombytes_buf(32) };
    serve([earlier]);
    expect(await prev.ensurePreviousIdentities('/api/v1')).toBe(1);
    const underV2 = wrapUnder(v2Of(earlier.root), sodium.randombytes_buf(32));
    expect(crypto.unwrapContentKeyWithVault(underV2.wrappedKey, underV2.nonce)).toBeNull();
  });

  it('a page without the root still takes the private keys', async () => {
    await load(false);
    const earlier = { priv: sodium.crypto_box_keypair().privateKey, root: sodium.randombytes_buf(32) };
    serve([earlier]);
    expect(await prev.ensurePreviousIdentities('/api/v1')).toBe(1);
    expect(crypto.earlierVaultKeysV2([sealRoot(earlier.root, currentRoot)])).toEqual([]);
  });

  it('a re-check adds a root restored since, and only ever adds', async () => {
    await load();
    const older = { priv: sodium.crypto_box_keypair().privateKey };
    serve([older]);
    expect(await prev.ensurePreviousIdentities('/api/v1')).toBe(1);
    const restored = { priv: sodium.crypto_box_keypair().privateKey, root: sodium.randombytes_buf(32) };
    serve([older, restored]);
    expect(await prev.recheckPreviousIdentities('/api/v1')).toBe(2);
    expect(crypto.getPreviousVaultKeys()).toHaveLength(3);
    const underV2 = wrapUnder(v2Of(restored.root), sodium.randombytes_buf(32));
    expect(crypto.vaultKeyThatOpens(underV2.wrappedKey, underV2.nonce)).toBe('recovered');
    // An answer without the root takes nothing away.
    serve([older]);
    expect(await prev.recheckPreviousIdentities('/api/v1')).toBe(0);
    expect(crypto.getPreviousVaultKeys()).toHaveLength(3);
  });
});
