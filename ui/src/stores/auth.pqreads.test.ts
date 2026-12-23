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

// Post-quantum readiness: a browser tab whose keys load with the account root
// reports bits 1 | 2 for its session, once; without a root, or inside a native
// shell, it reports nothing.

import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import sodiumInit from 'libsodium-wrappers';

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

const ME = { id: 'aaaaaaaa-0000-4000-8000-000000000001', email: 'me@example.test' };
const START = 'https://note.pingolindev.com/';
const b64 = (b: Uint8Array) => sodium.to_base64(b, sodium.base64_variants.ORIGINAL);

let session: Storage;
let fetchMock: ReturnType<typeof vi.fn>;
let meKeys: Record<string, string>;
let extraWindow: Record<string, unknown>;
let lastReport: Response | undefined;

/** This tab already holds the account's keys, as a reload finds them. */
function tabHoldsKeys(withRoot: boolean) {
  const box = sodium.crypto_box_keypair();
  const sign = sodium.crypto_sign_keypair();
  const vault = sodium.crypto_generichash(32, box.privateKey, sodium.from_string('pingolin-note-vault'));
  meKeys = { sharing_public_key: b64(box.publicKey), signing_public_key: b64(sign.publicKey) };
  session.setItem('pingolin_note_tab_account', ME.id);
  session.setItem('pingolin_note_session_key', b64(vault));
  session.setItem('pingolin_note_sharing_priv', b64(box.privateKey));
  session.setItem('pingolin_note_sharing_pub', b64(box.publicKey));
  session.setItem('pingolin_note_sign_secret', b64(sign.privateKey));
  session.setItem('pingolin_note_sign_public', b64(sign.publicKey));
  if (withRoot) session.setItem('pingolin_note_pq_root', b64(sodium.randombytes_buf(32)));
}

async function checkAuth() {
  vi.resetModules();
  const crypto = await import('../lib/crypto');
  await crypto.initCrypto();
  const { authStore } = await import('./auth');
  const done = authStore.checkAuth();
  await vi.advanceTimersByTimeAsync(10_000);
  await done;
  return { crypto, authStore };
}

const reports = () => fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/auth/session/pq-reads'));

beforeEach(() => {
  meKeys = {};
  extraWindow = {};
  session = memoryStorage();
  vi.stubGlobal('sessionStorage', session);
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('history', { replaceState: () => {} });
  vi.stubGlobal('document', {
    createElement: () => ({ setAttribute() {}, style: {}, addEventListener() {}, parentNode: null }),
    body: { appendChild() {} },
  });
  fetchMock = vi.fn(async (url: string) => {
    const json = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if (url.endsWith('/auth/me')) return json(200, { success: true, data: { ...ME, ...meKeys } });
    if (url.endsWith('/auth/session/pq-reads')) return (lastReport = json(200, { success: true, data: null }));
    return json(404, { success: false });
  });
  vi.stubGlobal('fetch', fetchMock);
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function stubWindow() {
  vi.stubGlobal('window', Object.assign({
    location: { href: START, hostname: 'note.pingolindev.com', pathname: '/', search: '', hash: '' },
    addEventListener: () => {},
    removeEventListener: () => {},
  }, extraWindow));
}

describe('post-quantum readiness report', () => {
  it('a browser tab with the root reports its bits for its session, once: 1 | 2 | 16, and 32 with the writers on', async () => {
    stubWindow();
    tabHoldsKeys(true);
    const { crypto } = await checkAuth();
    expect(crypto.hasPqRoot()).toBe(true);
    expect(reports()).toHaveLength(1);
    const [, init] = reports()[0];
    expect(init.method).toBe('PUT');
    expect(JSON.parse(init.body)).toEqual({ reads: 19 | 32, client: 'web' });
    // The answer is read: an unread body leaves the request open in the browser.
    expect(lastReport?.bodyUsed).toBe(true);
  });

  it('where the page writes seals, it reports bit 32 too: each seal goes with its ML-DSA half', async () => {
    stubWindow();
    tabHoldsKeys(true);
    localStorage.setItem('pq-seal-writers', 'true');
    await checkAuth();
    expect(reports()).toHaveLength(1);
    expect(JSON.parse(reports()[0][1].body)).toEqual({ reads: 19 | 32, client: 'web' });
  });

  it('with writers turned off it reports 1 | 2 | 16 only', async () => {
    stubWindow();
    tabHoldsKeys(true);
    localStorage.setItem('pq-seal-writers', 'false');
    await checkAuth();
    expect(JSON.parse(reports()[0][1].body)).toEqual({ reads: 19, client: 'web' });
  });

  it('a tab without the root reports nothing', async () => {
    stubWindow();
    tabHoldsKeys(false);
    const { crypto } = await checkAuth();
    expect(crypto.isCryptoReady()).toBe(true);
    expect(reports()).toHaveLength(0);
  });

  it('the web UI inside the Android shell reports nothing, though it holds the root', async () => {
    // offlineShell.ts ANDROID_SHELL_UA_TOKEN: the shell's user-agent mark.
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Linux; Android 14) PingolinNativeShell' });
    stubWindow();
    tabHoldsKeys(true);
    const { crypto } = await checkAuth();
    expect(crypto.hasPqRoot()).toBe(true);
    expect(reports()).toHaveLength(0);
  });

  it('the web UI inside the iOS key-bridge shell reports nothing (the app does)', async () => {
    extraWindow = { __pingolinKeyBridge: { version: 1, signing: true } };
    stubWindow();
    tabHoldsKeys(true);
    await checkAuth();
    expect(reports()).toHaveLength(0);
  });
});
