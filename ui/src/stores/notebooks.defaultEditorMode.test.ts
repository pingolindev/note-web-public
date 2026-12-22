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

import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * The account's default editor mode (`defaultEditorMode` in the metadata blob,
 * lib/defaultEditorMode) through the real notebooks store, and between it and
 * this device's settings (stores/defaultEditorMode): every rewrite of the blob
 * keeps it, a choice writes it, and a device that follows the account takes
 * what another device chose.
 */

const apiRequest = vi.fn();
vi.mock('../lib/apiClient', () => ({ apiRequest: (...a: unknown[]) => apiRequest(...a) }));
vi.mock('../lib/crypto', () => ({
  isCryptoReady: () => true,
  generateContentKey: () => new Uint8Array(32).fill(7),
  wrapContentKeyWithVault: () => ({ wrappedKey: 'wrap-1', nonce: 'wrapn-1' }),
  unwrapContentKeyWithVault: () => new Uint8Array(32).fill(7),
  encryptWithContentKey: (plaintext: string) => ({ ciphertext: plaintext, nonce: 'n' }),
  decryptWithContentKey: (d: { ciphertext: string }) => d.ciphertext,
  encryptNote: (plaintext: string) => ({ ciphertext: plaintext, nonce: 'n' }),
  // A list from before a password reset: no key here opens it.
  decryptNote: (d: { ciphertext: string }) => {
    if (d.ciphertext.startsWith('LOCKED:')) throw new Error('no key opens it');
    return d.ciphertext;
  },
  decryptNoteWithRecoveredVault: () => null,
  vaultKeyThatOpens: () => null,
}));

const stored = new Map<string, string>();
vi.mock('../lib/account', async (orig) => {
  const real = await orig<typeof import('../lib/account')>();
  return {
    ...real,
    scopedGetItem: (k: string) => (real.getTabAccount() ? stored.get(k) ?? null : null),
    scopedSetItem: (k: string, v: string) => { if (real.getTabAccount()) stored.set(k, v); },
    scopedRemoveItem: (k: string) => { if (real.getTabAccount()) stored.delete(k); },
  };
});

const ACCOUNT = '0e0e0e0e-0000-4000-8000-00000000000e';
const META = 'mmmmmmmm-mmmm-4mmm-8mmm-mmmmmmmmmmmm';
const N1 = '11111111-1111-4111-8111-111111111111';
const N2 = '22222222-2222-4222-8222-222222222222';
const NOTE = '33333333-3333-4333-8333-333333333333';
const Y2 = 'removed-elsewhere@example.test';
const W = 'stays@example.test';
const entry = (email: string) => ({ email, permission: 'edit' as const, publicKey: null, userId: null, signingPublicKey: null });
const nbs = [{ id: N1, name: 'A' }, { id: N2, name: 'B' }];
/** The server now: another device took Y2 off N2. */
const serverNow = { notebooks: nbs, labelColors: {}, notebookShares: { [N1]: [entry(W)], [N2]: [entry(W)] } };
/** This device's cache, from before that. */
const staleCache = { notebooks: nbs, labelColors: {}, notebookShares: { [N1]: [entry(W)], [N2]: [entry(Y2), entry(W)] } };
/** Fields this build does not model: a newer client's, and a repair record. */
const otherFields = {
  futureField: { written: 'by a newer client' },
  rescuedNotes: { [NOTE]: [{ wrappedKey: 'old-k', wrappedKeyNonce: 'old-n' }] },
};

type Call = { url: string; method: string; body?: any };
const calls: Call[] = [];
let serverVersion = 5;
let putFails = false;
let notebooksStore: typeof import('./notebooks').notebooksStore;

function server() {
  apiRequest.mockImplementation(async (url: string, opts?: { method?: string; body?: any }) => {
    const c = { url, method: opts?.method ?? 'GET', body: opts?.body };
    calls.push(c);
    if (c.method === 'PUT' && url === `/api/v1/items/${META}`) {
      if (putFails) return { success: false, status: 503, error: 'unavailable' };
      if (c.body.expected_version !== serverVersion) return { success: false, status: 409, error: 'conflict' };
      serverVersion += 1;
      return { success: true, data: { version: serverVersion } };
    }
    return { success: false, status: 404 };
  });
}

const puts = () => calls.filter(c => c.method === 'PUT' && c.url === `/api/v1/items/${META}`);
const lastPut = () => JSON.parse(puts()[puts().length - 1].body.encrypted_content);
const emailsIn = (list: { email: string }[] | undefined) => (list ?? []).map(r => r.email);
const rowOf = (meta: object | string, version: number) => ({ id: META, item_type: 10, version, deleted: false,
  encrypted_content: typeof meta === 'string' ? meta : JSON.stringify(meta), content_nonce: 'n', updated_at: 't' });
const tick = (ms = 20) => new Promise(r => setTimeout(r, ms));

/** As in the app: the store module loads before the account is confirmed. */
async function load() {
  const acct = await import('../lib/account');
  acct.setTabAccount(null);
  ({ notebooksStore } = await import('./notebooks'));
  acct.setTabAccount(ACCOUNT);
  notebooksStore.beginHoldsRead().loaded([]);
}

async function start(opts: { cache: object; savedBase?: object }) {
  stored.clear();
  stored.set('pingolin_note_metadata', JSON.stringify(opts.cache));
  if (opts.savedBase) stored.set('pingolin_note_metadata_base', JSON.stringify(opts.savedBase));
  await load();
}

/** A reload: this account's localStorage stays. */
async function reload() {
  vi.resetModules();
  await load();
}

beforeEach(async () => {
  await tick(30);
  vi.clearAllMocks();
  vi.resetModules();
  calls.length = 0;
  serverVersion = 5;
  putFails = false;
  server();
});


function stubDocument() {
  vi.stubGlobal('document', { documentElement: { classList: { add() {}, remove() {}, toggle() {} } } });
  const local = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => local.get(k) ?? null,
    setItem: (k: string, v: string) => { local.set(k, String(v)); },
    removeItem: (k: string) => { local.delete(k); },
  });
  return local;
}

describe("the account's default in the blob", () => {
  it('a rewrite for anything else keeps it', async () => {
    const withDefault = { ...serverNow, defaultEditorMode: 'hybrid' };
    await start({ cache: withDefault });
    notebooksStore.loadFromSyncedItems([rowOf(withDefault, 5)]);
    notebooksStore.markPulled();
    notebooksStore.setEditorModeFor(NOTE, 'markdown', 'hybrid');
    notebooksStore.setLabelColor('urgent', '#f00');
    await vi.waitFor(() => expect(puts().length).toBeGreaterThan(0));
    await tick();
    const landed = lastPut();
    expect(landed.defaultEditorMode).toBe('hybrid');
    expect(landed.editorModes).toEqual({ [NOTE]: 'markdown' });
    expect(landed.labelColors).toEqual({ urgent: '#f00' });
  });

  it('is read from the list, and a value that is not a mode reads as none', async () => {
    await start({ cache: { ...serverNow, defaultEditorMode: 'markdown' } });
    expect(notebooksStore.accountEditorMode()).toBe('markdown');
    notebooksStore.loadFromSyncedItems([rowOf({ ...serverNow, defaultEditorMode: 'wysiwyg' }, 5)]);
    expect(notebooksStore.accountEditorMode()).toBeNull();
  });

  it('a choice writes it; the same choice again writes nothing', async () => {
    await start({ cache: serverNow });
    notebooksStore.loadFromSyncedItems([rowOf(serverNow, 5)]);
    notebooksStore.markPulled();
    notebooksStore.setAccountEditorMode('markdown');
    await vi.waitFor(() => expect(puts().length).toBe(1));
    expect(lastPut().defaultEditorMode).toBe('markdown');
    expect(notebooksStore.accountEditorMode()).toBe('markdown');
    notebooksStore.setAccountEditorMode('markdown');
    await tick();
    expect(puts().length).toBe(1);
  });

  it("is heard from this device's copy first, then from the server's list", async () => {
    const heard: Array<[string | null, boolean]> = [];
    const acct = await import('../lib/account');
    stored.clear();
    stored.set('pingolin_note_metadata', JSON.stringify({ ...serverNow, defaultEditorMode: 'hybrid' }));
    acct.setTabAccount(null);
    ({ notebooksStore } = await import('./notebooks'));
    notebooksStore.onAccountEditorMode((mode, fromServer) => { heard.push([mode, fromServer]); });
    acct.setTabAccount(ACCOUNT);
    notebooksStore.loadFromSyncedItems([rowOf({ ...serverNow, defaultEditorMode: 'markdown' }, 5)]);
    expect(heard[0]).toEqual(['hybrid', false]);
    expect(heard[heard.length - 1]).toEqual(['markdown', true]);
  });
});

describe('between this device and the account', () => {
  async function wired(opts: { cache: object; device?: object }) {
    const local = stubDocument();
    if (opts.device) local.set('pingolin_note_settings', JSON.stringify(opts.device));
    await start({ cache: opts.cache });
    const { settingsStore } = await import('./settings');
    const wiring = await import('./defaultEditorMode');
    return { settingsStore, wiring };
  }

  it("a device that follows the account takes the default another device chose", async () => {
    const { settingsStore } = await wired({ cache: serverNow });
    notebooksStore.loadFromSyncedItems([rowOf({ ...serverNow, defaultEditorMode: 'hybrid' }, 5)]);
    expect(settingsStore.settings().editorMode).toBe('hybrid');
  });

  it('a device that keeps its own does not', async () => {
    const { settingsStore } = await wired({ cache: serverNow, device: { editorMode: 'markdown', editorModePerDevice: true } });
    notebooksStore.loadFromSyncedItems([rowOf({ ...serverNow, defaultEditorMode: 'hybrid' }, 5)]);
    expect(settingsStore.settings().editorMode).toBe('markdown');
  });

  it("a choice in Settings is the account's too, unless this device keeps its own", async () => {
    const { settingsStore, wiring } = await wired({ cache: serverNow });
    notebooksStore.loadFromSyncedItems([rowOf(serverNow, 5)]);
    notebooksStore.markPulled();
    wiring.chooseDefaultEditorMode('hybrid');
    expect(settingsStore.settings().editorMode).toBe('hybrid');
    await vi.waitFor(() => expect(puts().length).toBe(1));
    expect(lastPut().defaultEditorMode).toBe('hybrid');

    wiring.setEditorModePerDevice(true);
    wiring.chooseDefaultEditorMode('markdown');
    expect(settingsStore.settings().editorMode).toBe('markdown');
    expect(notebooksStore.accountEditorMode()).toBe('hybrid');
    await tick();
    expect(puts().length).toBe(1);

    // Unticked, the device takes the account's default again.
    wiring.setEditorModePerDevice(false);
    expect(settingsStore.settings().editorMode).toBe('hybrid');
  });

  it("a device's Hybrid gives an empty account default its first value; an untouched Preview never does", async () => {
    let { settingsStore } = await wired({ cache: serverNow, device: { editorMode: 'hybrid' } });
    notebooksStore.loadFromSyncedItems([rowOf(serverNow, 5)]);
    notebooksStore.markPulled();
    await vi.waitFor(() => expect(puts().length).toBe(1));
    expect(lastPut().defaultEditorMode).toBe('hybrid');
    expect(settingsStore.settings().editorMode).toBe('hybrid');

    calls.length = 0;
    vi.resetModules();
    ({ settingsStore } = await wired({ cache: serverNow }));
    notebooksStore.loadFromSyncedItems([rowOf(serverNow, 6)]);
    notebooksStore.markPulled();
    await tick(60);
    expect(puts().length).toBe(0);
    expect(settingsStore.settings().editorMode).toBe('preview');
  });
});
