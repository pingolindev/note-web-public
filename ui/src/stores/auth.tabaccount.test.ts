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

import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import sodiumInit from 'libsodium-wrappers';

/**
 * checkAuth, the offline resume, the open-tab re-check and the stop, driven
 * through the real auth store:
 *   - the tab acts as the account /auth/me names, in its canonical spelling,
 *     and the keys it kept are used only if they are that account's;
 *   - the offline resume checks them against the keys the last confirmed
 *     session recorded;
 *   - an open tab re-checks /auth/me, and another account, or this account
 *     with other keys, wipes the tab and reloads it; so does the note
 *     server's 409, and after it nothing leaves the tab;
 *   - what older builds kept once per browser is adopted only by the owner
 *     the browser recorded.
 */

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

const ME = 'aaaaaaaa-0000-4000-8000-0000000000aa';
const OTHER = 'bbbbbbbb-0000-4000-8000-0000000000bb';
const b64 = (b: Uint8Array) => sodium.to_base64(b, sodium.base64_variants.ORIGINAL);
const vaultOf = (priv: Uint8Array) =>
  sodium.crypto_generichash(32, priv, sodium.from_string('pingolin-note-vault'));

interface Identity {
  box: { privateKey: Uint8Array; publicKey: Uint8Array };
  sign: { privateKey: Uint8Array; publicKey: Uint8Array };
}
const identity = (): Identity => ({ box: sodium.crypto_box_keypair(), sign: sodium.crypto_sign_keypair() });

/** What /auth/me answers: an account with keys, a status, or a thrown fetch. */
type MeAnswer =
  | { id: string; who: Identity; entitled?: unknown; rows?: unknown[]; name?: string | null }
  | { status: number; json: boolean }
  | 'throw';
let meAnswer: MeAnswer;

/**
 * What POST /auth/refresh answers: a status (auth's JSON unless `json` is
 * false), or a thrown fetch. `then` is what /auth/me answers from then on, as
 * when a refresh brings the access cookie back. By default auth refuses it, as
 * for a session that has ended.
 */
type RefreshAnswer =
  | { status: number; json?: boolean; body?: unknown; then?: MeAnswer; gate?: Promise<void> }
  | 'throw';
let refreshAnswer: RefreshAnswer;

let session: Storage;
let local: Storage;
let reload: ReturnType<typeof vi.fn>;
let fetchMock: ReturnType<typeof vi.fn>;
let crypto: typeof import('../lib/crypto');
let account: typeof import('../lib/account');
let authStore: typeof import('./auth').authStore;
let api: typeof import('../lib/apiClient');

function keep(who: Identity, acct?: string) {
  session.setItem('pingolin_note_session_key', b64(vaultOf(who.box.privateKey)));
  session.setItem('pingolin_note_sharing_priv', b64(who.box.privateKey));
  session.setItem('pingolin_note_sharing_pub', b64(who.box.publicKey));
  session.setItem('pingolin_note_sign_secret', b64(who.sign.privateKey));
  session.setItem('pingolin_note_sign_public', b64(who.sign.publicKey));
  if (acct) session.setItem('pingolin_note_tab_account', acct);
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

beforeEach(async () => {
  session = memoryStorage();
  local = memoryStorage();
  vi.stubGlobal('sessionStorage', session);
  vi.stubGlobal('localStorage', local);
  reload = vi.fn();
  vi.stubGlobal('window', {
    location: {
      href: 'https://note.pingolindev.com/', hostname: 'note.pingolindev.com',
      pathname: '/', search: '', hash: '', protocol: 'https:', reload,
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  });
  vi.stubGlobal('history', { replaceState: () => {} });
  vi.stubGlobal('document', {
    createElement: () => ({ setAttribute() {}, style: {}, addEventListener() {}, parentNode: null }),
    body: { appendChild() {} },
  });
  refreshAnswer = { status: 401 };
  fetchMock = vi.fn(async (url: string) => {
    if (url.endsWith('/auth/refresh')) {
      if (refreshAnswer === 'throw') throw new TypeError('Failed to fetch');
      if (refreshAnswer.gate) await refreshAnswer.gate;
      if (refreshAnswer.then) meAnswer = refreshAnswer.then;
      if (refreshAnswer.json === false) return new Response('<html>edge</html>', { status: refreshAnswer.status });
      return json(refreshAnswer.status, refreshAnswer.body ?? (refreshAnswer.status === 200
        ? { success: true, data: {} }
        : { success: false, error: 'Session revoked' }));
    }
    if (url.endsWith('/auth/me')) {
      if (meAnswer === 'throw') throw new TypeError('Failed to fetch');
      if ('status' in meAnswer) {
        return meAnswer.json
          ? json(meAnswer.status, { success: false, error: 'no session' })
          : new Response('<html>down</html>', { status: meAnswer.status });
      }
      return json(200, {
        success: true,
        data: {
          id: meAnswer.id, email: 'me@example.test',
          sharing_public_key: b64(meAnswer.who.box.publicKey),
          signing_public_key: b64(meAnswer.who.sign.publicKey),
          ...(meAnswer.entitled === undefined ? {} : { entitled_products: meAnswer.entitled }),
          ...(meAnswer.rows === undefined ? {} : { subscriptions: meAnswer.rows }),
          ...(meAnswer.name === undefined ? {} : { display_name: meAnswer.name }),
        },
      });
    }
    if (url.includes('/auth/client-key')) return json(503, { success: false, error: 'down' });
    return json(200, { success: true, data: {} });
  });
  vi.stubGlobal('fetch', fetchMock);

  vi.resetModules();
  crypto = await import('../lib/crypto');
  await crypto.initCrypto();
  account = await import('../lib/account');
  api = await import('../lib/apiClient');
  ({ authStore } = await import('./auth'));
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function runCheckAuth(): Promise<void> {
  const done = authStore.checkAuth();
  await vi.advanceTimersByTimeAsync(10_000);
  await done;
}

async function signedInAsMe(): Promise<Identity> {
  const me = identity();
  keep(me);
  meAnswer = { id: ME, who: me };
  await runCheckAuth();
  expect(crypto.isCryptoReady()).toBe(true);
  return me;
}

describe('checkAuth', () => {
  it('caches the confirmed session with its registered public keys', async () => {
    const me = await signedInAsMe();
    const cachedSession = JSON.parse(local.getItem('pingolin_note_session')!);
    expect(cachedSession.id).toBe(ME);
    expect(cachedSession.sharing_public_key).toBe(b64(me.box.publicKey));
    expect(cachedSession.signing_public_key).toBe(b64(me.sign.publicKey));
  });

  /**
   * The display name /auth/me states is the account's own name,
   * which an invitation e-mail to an address with no account gives
   * for its sharer (auth hands Note's server nobody's name). The
   * page's user must carry it, or every invitation goes out unnamed.
   */
  it('keeps the display name /auth/me states, and caches it with the session', async () => {
    const me = identity();
    keep(me);
    meAnswer = { id: ME, who: me, name: 'Ann Lee' };
    await runCheckAuth();
    expect(authStore.user()?.display_name).toBe('Ann Lee');
    expect(JSON.parse(local.getItem('pingolin_note_session')!).display_name).toBe('Ann Lee');
  });

  it('has no display name when /auth/me states none', async () => {
    await signedInAsMe();
    expect(authStore.user()?.display_name).toBeNull();
  });

  it('acts as the canonical id /auth/me names', async () => {
    const me = identity();
    keep(me);
    meAnswer = { id: ME.toUpperCase(), who: me };
    await runCheckAuth();
    expect(authStore.user()?.id).toBe(ME);
    expect(account.getTabAccount()).toBe(ME);
    expect(crypto.isCryptoReady()).toBe(true);
  });

  it('signs out on an id that is not an account id, restoring nothing', async () => {
    const me = identity();
    keep(me);
    meAnswer = { id: 'not-an-id', who: me };
    await runCheckAuth();
    expect(authStore.isAuthenticated()).toBe(false);
    expect(crypto.isCryptoReady()).toBe(false);
  });

  it("another account's keys in this tab are wiped before anything runs", async () => {
    keep(identity(), ME);
    meAnswer = { id: ME, who: identity() };
    await runCheckAuth();
    expect(crypto.isCryptoReady()).toBe(false);
    expect(session.getItem('pingolin_note_sharing_priv')).toBeNull();
  });

  it('a shell hand-off before checkAuth confirms an account is refused', () => {
    keep(identity());
    expect(authStore.adoptSessionKeys()).toBe(false);
    expect(crypto.isCryptoReady()).toBe(false);
    expect(session.getItem('pingolin_note_sharing_priv')).not.toBeNull();
  });
});

describe("what older builds kept once per browser", () => {
  it('the recorded owner adopts it; other accounts\' stores go, their kept trust stays', async () => {
    local.setItem('pingolin_note_owner', ME);
    local.setItem('pingolin_note_gen_floor', '{"n1":3}');
    local.setItem(`pingolin_note_gen_floor.${OTHER}`, '{"n2":1}');
    local.setItem(`pingolin_note_metadata.${OTHER}`, '{}');
    await signedInAsMe();
    expect(local.getItem(`pingolin_note_gen_floor.${ME}`)).toBe('{"n1":3}');
    expect(local.getItem('pingolin_note_gen_floor')).toBeNull();
    expect(local.getItem(`pingolin_note_metadata.${OTHER}`)).toBeNull();
    // Floors are kept trust, like pins: another account's sign-in keeps them.
    expect(local.getItem(`pingolin_note_gen_floor.${OTHER}`)).toBe('{"n2":1}');
  });

  it("a different account signing in sweeps the browser's leftovers of the last one", async () => {
    local.setItem('pingolin_note_owner', OTHER);
    local.setItem('pingolin_note_settings', '{"theme":"dark"}');
    const me = identity();
    keep(me);
    meAnswer = { id: ME, who: me };
    await runCheckAuth();
    expect(local.getItem('pingolin_note_settings')).toBeNull();
    expect(local.getItem('pingolin_note_owner')).toBe(ME);
    // This tab's kept keys went with the last owner's session, unchecked.
    expect(session.getItem('pingolin_note_sharing_priv')).toBeNull();
  });

  it('with no recorded owner it is deleted unread', async () => {
    local.setItem('pingolin_note_gen_floor', '{"n1":3}');
    await signedInAsMe();
    expect(local.getItem(`pingolin_note_gen_floor.${ME}`)).toBeNull();
    expect(local.getItem('pingolin_note_gen_floor')).toBeNull();
  });
});

describe('the open-tab re-check', () => {
  it('another account signed in elsewhere: wiped, reloaded, and nothing leaves the tab after', async () => {
    await signedInAsMe();
    meAnswer = { id: OTHER, who: identity() };
    await authStore.recheckAccount();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(crypto.isCryptoReady()).toBe(false);
    expect(session.getItem('pingolin_note_session_key')).toBeNull();

    const calls = fetchMock.mock.calls.length;
    const r = await api.apiRequest('/api/v1/items', { method: 'POST', body: {} });
    expect(account.isAccountStop(r)).toBe(true);
    expect(fetchMock.mock.calls.length).toBe(calls);
  });

  it('another account id is a stop even with the same keys', async () => {
    const me = await signedInAsMe();
    meAnswer = { id: OTHER, who: me };
    await authStore.recheckAccount();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('this account with other keys (a reset elsewhere): wiped and reloaded', async () => {
    await signedInAsMe();
    meAnswer = { id: ME, who: identity() };
    await authStore.recheckAccount();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(crypto.isCryptoReady()).toBe(false);
  });

  it('the same account and keys: nothing happens', async () => {
    const me = await signedInAsMe();
    meAnswer = { id: ME.toUpperCase(), who: me };
    await authStore.recheckAccount();
    expect(reload).not.toHaveBeenCalled();
    expect(crypto.isCryptoReady()).toBe(true);
  });

  it('a network failure proves nothing', async () => {
    await signedInAsMe();
    meAnswer = 'throw';
    await authStore.recheckAccount();
    meAnswer = { status: 503, json: false };
    await authStore.recheckAccount();
    expect(reload).not.toHaveBeenCalled();
    expect(crypto.isCryptoReady()).toBe(true);
  });

  it('a definite sign-out wipes and reloads', async () => {
    await signedInAsMe();
    meAnswer = { status: 401, json: true };
    // The session has ended: auth refuses its refresh too.
    refreshAnswer = { status: 401 };
    await authStore.recheckAccount();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(crypto.isCryptoReady()).toBe(false);
  });

  it('asks nothing before an account is confirmed', async () => {
    await authStore.recheckAccount();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  describe('inside a native shell, where the app re-seeds the cookie', () => {
    const meCalls = () => fetchMock.mock.calls.filter(([u]) => String(u).endsWith('/auth/me')).length;
    const refreshCalls = () => fetchMock.mock.calls.filter(([u]) => String(u).endsWith('/auth/refresh')).length;
    async function recheck(): Promise<void> {
      const done = authStore.recheckAccount();
      await vi.advanceTimersByTimeAsync(10_000);
      await done;
    }

    it('a 401 the app then fixes is not a sign-out: nothing is wiped', async () => {
      const me = await signedInAsMe();
      vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Linux; Android 11) PingolinNativeShell' });
      const before = meCalls();
      meAnswer = { status: 401, json: true };
      fetchMock.mockImplementationOnce(async () => json(401, { success: false, error: 'expired' }));
      // The first retry finds the app's fresh cookie.
      setTimeout(() => { meAnswer = { id: ME, who: me }; }, 200);
      await recheck();
      expect(reload).not.toHaveBeenCalled();
      expect(crypto.isCryptoReady()).toBe(true);
      expect(meCalls() - before).toBeGreaterThanOrEqual(2);
      // The app holds the refresh token: the page never refreshes one itself.
      expect(refreshCalls()).toBe(0);
    });

    it('a 401 that stays is still a sign-out, after the retries', async () => {
      await signedInAsMe();
      vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Linux; Android 11) PingolinNativeShell' });
      const before = meCalls();
      meAnswer = { status: 401, json: true };
      await recheck();
      expect(reload).toHaveBeenCalledTimes(1);
      expect(crypto.isCryptoReady()).toBe(false);
      expect(meCalls() - before).toBe(4);
      expect(refreshCalls()).toBe(0);
    });

    it('in a browser there are no retries: the page refreshes, and a refused refresh is the sign-out', async () => {
      await signedInAsMe();
      vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/130' });
      const before = meCalls();
      meAnswer = { status: 401, json: true };
      refreshAnswer = { status: 401 };
      await recheck();
      expect(reload).toHaveBeenCalledTimes(1);
      // One ask, the refresh, one ask after it.
      expect(meCalls() - before).toBe(2);
      expect(refreshCalls()).toBe(1);
    });

    it('a 401 seen while the page is hidden decides nothing until the page is in view', async () => {
      const me = await signedInAsMe();
      vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Linux; Android 11) PingolinNativeShell' });
      const listeners: Array<() => void> = [];
      const doc = {
        visibilityState: 'hidden',
        addEventListener: (_: string, f: () => void) => listeners.push(f),
        removeEventListener: () => {},
        createElement: () => ({ setAttribute() {}, style: {}, addEventListener() {}, parentNode: null }),
        body: { appendChild() {} },
      };
      vi.stubGlobal('document', doc);
      const before = meCalls();
      meAnswer = { status: 401, json: true };
      await recheck();
      // Hidden: one ask, no retries, nothing wiped.
      expect(reload).not.toHaveBeenCalled();
      expect(crypto.isCryptoReady()).toBe(true);
      expect(meCalls() - before).toBe(1);
      // In view, after the app re-seeded: the re-check finds the session.
      doc.visibilityState = 'visible';
      meAnswer = { id: ME, who: me };
      await recheck();
      expect(reload).not.toHaveBeenCalled();
      expect(crypto.isCryptoReady()).toBe(true);
    });

    it('a hidden boot check waits until the page is in view before it decides', async () => {
      const me = identity();
      keep(me);
      vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Linux; Android 11) PingolinNativeShell' });
      const listeners: Array<() => void> = [];
      const doc = {
        visibilityState: 'hidden',
        addEventListener: (_: string, f: () => void) => listeners.push(f),
        removeEventListener: () => {},
        createElement: () => ({ setAttribute() {}, style: {}, addEventListener() {}, parentNode: null }),
        body: { appendChild() {} },
      };
      vi.stubGlobal('document', doc);
      meAnswer = { status: 401, json: true };
      const done = authStore.checkAuth();
      await vi.advanceTimersByTimeAsync(30_000);
      // Still hidden a long while later: nothing decided, nothing wiped.
      expect(authStore.isAuthenticated()).toBe(false);
      expect(reload).not.toHaveBeenCalled();
      // The app comes back and re-seeds; the page comes into view.
      meAnswer = { id: ME, who: me };
      doc.visibilityState = 'visible';
      listeners.forEach((f) => f());
      await vi.advanceTimersByTimeAsync(10_000);
      await done;
      expect(authStore.isAuthenticated()).toBe(true);
      expect(crypto.isCryptoReady()).toBe(true);
    });

    it('the boot check waits for the app in a shell too', async () => {
      const me = identity();
      keep(me);
      vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Linux; Android 11) PingolinNativeShell' });
      meAnswer = { status: 401, json: true };
      // The app's cookie lands about a second into the boot.
      setTimeout(() => { meAnswer = { id: ME, who: me }; }, 1000);
      await runCheckAuth();
      expect(crypto.isCryptoReady()).toBe(true);
      expect(authStore.isAuthenticated()).toBe(true);
      expect(refreshCalls()).toBe(0);
    });
  });
});

/**
 * A browser's access cookie can be
 * gone or revoked while its session lives: on a session that never times out
 * it lapses after a day and the refresh cookie after 30, and a refresh by
 * another of our pages whose reply never reached the browser revokes the one
 * it holds. /auth/me then answers a JSON 401. Taken for a
 * sign-out, it would wipe the browser's copy of the account (settings,
 * decrypted cache, edits not yet synced) and reload, and the account portal
 * would refresh the session and hand the key back without asking for a
 * sign-in. So the page refreshes
 * first, as Track web and the portal do, and wipes only for a session that
 * has ended.
 */
describe('in a browser, a denial the session refresh cures', () => {
  const SETTINGS = '{"editorMode":"hybrid"}';
  const refreshCalls = () =>
    fetchMock.mock.calls.filter(([u]) => String(u).endsWith('/auth/refresh')) as unknown as Array<[string, RequestInit]>;

  async function signedInWithSettings(): Promise<Identity> {
    const me = await signedInAsMe();
    local.setItem('pingolin_note_settings', SETTINGS);
    return me;
  }

  describe('the open-tab re-check', () => {
    it('an access cookie the refresh brings back: nothing wiped, nothing reloaded', async () => {
      const me = await signedInWithSettings();
      meAnswer = { status: 401, json: true };
      refreshAnswer = { status: 200, then: { id: ME, who: me } };
      await authStore.recheckAccount();
      expect(reload).not.toHaveBeenCalled();
      expect(crypto.isCryptoReady()).toBe(true);
      expect(local.getItem('pingolin_note_settings')).toBe(SETTINGS);
      expect(local.getItem('pingolin_note_owner')).toBe(ME);
      expect(local.getItem('pingolin_note_session')).not.toBeNull();
      expect(refreshCalls()).toHaveLength(1);
    });

    it("the refresh is a POST to this origin's auth proxy, naming the tab's account", async () => {
      const me = await signedInWithSettings();
      meAnswer = { status: 401, json: true };
      refreshAnswer = { status: 200, then: { id: ME, who: me } };
      await authStore.recheckAccount();
      const [[url, init]] = refreshCalls();
      expect(url).toBe('/api/v1/auth/refresh');
      expect(init.method).toBe('POST');
      expect(init.credentials).toBe('include');
      expect(new Headers(init.headers).get('X-Pingolin-Account')).toBe(ME);
    });

    it('a session that has ended, its refresh refused too: wiped and reloaded', async () => {
      await signedInWithSettings();
      meAnswer = { status: 401, json: true };
      refreshAnswer = { status: 401 };
      await authStore.recheckAccount();
      expect(reload).toHaveBeenCalledTimes(1);
      expect(crypto.isCryptoReady()).toBe(false);
      expect(local.getItem('pingolin_note_settings')).toBeNull();
      expect(local.getItem('pingolin_note_session')).toBeNull();
    });

    it('a refused refresh while another tab moved the session on: /auth/me answers, nothing wiped', async () => {
      const me = await signedInWithSettings();
      meAnswer = { status: 401, json: true };
      refreshAnswer = { status: 401, then: { id: ME, who: me } };
      await authStore.recheckAccount();
      expect(reload).not.toHaveBeenCalled();
      expect(local.getItem('pingolin_note_settings')).toBe(SETTINGS);
    });

    it("a refresh that gets no answer of auth's decides nothing", async () => {
      await signedInWithSettings();
      meAnswer = { status: 401, json: true };
      const answers: RefreshAnswer[] = ['throw', { status: 503, json: false }, { status: 403, json: false }, { status: 502 }];
      for (const answer of answers) {
        refreshAnswer = answer;
        await authStore.recheckAccount();
      }
      expect(refreshCalls()).toHaveLength(answers.length);
      expect(reload).not.toHaveBeenCalled();
      expect(crypto.isCryptoReady()).toBe(true);
      expect(local.getItem('pingolin_note_settings')).toBe(SETTINGS);
    });

    it('a refresh that works while /auth/me still refuses decides nothing', async () => {
      await signedInWithSettings();
      meAnswer = { status: 401, json: true };
      refreshAnswer = { status: 200 };
      await authStore.recheckAccount();
      expect(reload).not.toHaveBeenCalled();
      expect(local.getItem('pingolin_note_settings')).toBe(SETTINGS);
    });

    it("a refresh into another account's session stops the tab, as any request of another account's does", async () => {
      await signedInWithSettings();
      meAnswer = { status: 401, json: true };
      refreshAnswer = { status: 409, body: { success: false, error_code: 'account_mismatch' } };
      await authStore.recheckAccount();
      expect(reload).toHaveBeenCalledTimes(1);
      expect(crypto.isCryptoReady()).toBe(false);
      expect(account.isStopped()).toBe(true);
      // The stop drops this tab's keys; the account's own stores stay for when it is back.
      expect(local.getItem('pingolin_note_settings')).toBe(SETTINGS);
    });

    it('two re-checks at once send one refresh', async () => {
      const me = await signedInWithSettings();
      meAnswer = { status: 401, json: true };
      let open!: () => void;
      refreshAnswer = { status: 200, then: { id: ME, who: me }, gate: new Promise<void>((r) => { open = r; }) };
      const both = Promise.all([authStore.recheckAccount(), authStore.recheckAccount()]);
      await vi.advanceTimersByTimeAsync(100);
      open();
      await both;
      expect(refreshCalls()).toHaveLength(1);
      expect(reload).not.toHaveBeenCalled();
      expect(local.getItem('pingolin_note_settings')).toBe(SETTINGS);
    });
  });

  describe('at start', () => {
    it('an access cookie the refresh brings back: signed in, nothing wiped', async () => {
      const me = identity();
      keep(me);
      local.setItem('pingolin_note_owner', ME);
      local.setItem('pingolin_note_settings', SETTINGS);
      meAnswer = { status: 401, json: true };
      refreshAnswer = { status: 200, then: { id: ME, who: me } };
      await runCheckAuth();
      expect(authStore.isAuthenticated()).toBe(true);
      expect(authStore.isOffline()).toBe(false);
      expect(crypto.isCryptoReady()).toBe(true);
      expect(local.getItem('pingolin_note_settings')).toBe(SETTINGS);
      expect(refreshCalls()).toHaveLength(1);
      // No account is confirmed yet, so the refresh names none.
      expect(new Headers(refreshCalls()[0][1].headers).get('X-Pingolin-Account')).toBeNull();
    });

    it('a session that has ended, its refresh refused too: wiped and signed out', async () => {
      keep(identity());
      local.setItem('pingolin_note_owner', ME);
      local.setItem('pingolin_note_settings', SETTINGS);
      meAnswer = { status: 401, json: true };
      refreshAnswer = { status: 401 };
      await runCheckAuth();
      expect(authStore.isAuthenticated()).toBe(false);
      expect(local.getItem('pingolin_note_settings')).toBeNull();
      expect(local.getItem('pingolin_note_owner')).toBeNull();
    });

    it('a refresh with no answer wipes nothing: the last confirmed session resumes', async () => {
      const me = identity();
      keep(me, ME);
      local.setItem('pingolin_note_owner', ME);
      local.setItem('pingolin_note_session', JSON.stringify({
        id: ME, email: 'me@example.test', verifiedAt: Date.now(),
        sharing_public_key: b64(me.box.publicKey), signing_public_key: b64(me.sign.publicKey),
      }));
      local.setItem('pingolin_note_settings', SETTINGS);
      meAnswer = { status: 401, json: true };
      refreshAnswer = 'throw';
      await runCheckAuth();
      expect(authStore.isAuthenticated()).toBe(true);
      expect(authStore.isOffline()).toBe(true);
      expect(local.getItem('pingolin_note_settings')).toBe(SETTINGS);
    });

    it("a refresh that opens another account's session: the owner-mismatch wipe still runs", async () => {
      keep(identity());
      local.setItem('pingolin_note_owner', ME);
      local.setItem('pingolin_note_settings', SETTINGS);
      meAnswer = { status: 401, json: true };
      refreshAnswer = { status: 200, then: { id: OTHER, who: identity() } };
      await runCheckAuth();
      expect(authStore.user()?.id).toBe(OTHER);
      expect(local.getItem('pingolin_note_settings')).toBeNull();
      expect(local.getItem('pingolin_note_owner')).toBe(OTHER);
      expect(crypto.isCryptoReady()).toBe(false);
    });
  });
});

describe('the plan', () => {
  const cachedPlan = () => JSON.parse(local.getItem('pingolin_note_session')!).entitled_products;

  async function signedInHolding(entitled: unknown, rows?: unknown[]): Promise<Identity> {
    const me = identity();
    keep(me);
    meAnswer = { id: ME, who: me, entitled, rows };
    await runCheckAuth();
    return me;
  }

  it("is auth's list of what the account holds, and only that", async () => {
    await signedInHolding(['note']);
    expect(authStore.subscriptionTier()).toBe('Premium');
    expect(cachedPlan()).toEqual(['note']);
  });

  it('a package with Note in it is Premium whichever product came first', async () => {
    // What /auth/me sends: one row, named after the anchor product.
    await signedInHolding(['note', 'track'], [{ status: 'active', product_slug: 'track' }]);
    expect(authStore.subscriptionTier()).toBe('Premium');
  });

  it('a renewal in past_due is Premium, as the note server serves it', async () => {
    await signedInHolding(['note'], [{ status: 'past_due', product_slug: 'note' }]);
    expect(authStore.subscriptionTier()).toBe('Premium');
  });

  it('a plan for Track alone is not Note', async () => {
    await signedInHolding(['track']);
    expect(authStore.subscriptionTier()).toBe('Free');
  });

  it('rows with no list behind them grant nothing', async () => {
    await signedInHolding(undefined, [{ status: 'active', product_slug: 'note' }]);
    expect(authStore.subscriptionTier()).toBe('Free');
  });

  it('a plan bought while the tab is open arrives with the next re-check', async () => {
    const me = await signedInHolding([]);
    expect(authStore.subscriptionTier()).toBe('Free');
    const { verifiedAt } = JSON.parse(local.getItem('pingolin_note_session')!);
    vi.advanceTimersByTime(60_000);

    meAnswer = { id: ME, who: me, entitled: ['note'] };
    await authStore.recheckAccount();
    expect(authStore.subscriptionTier()).toBe('Premium');
    expect(reload).not.toHaveBeenCalled();
    // An offline start sees the same plan, and the trust window has not moved.
    expect(cachedPlan()).toEqual(['note']);
    expect(JSON.parse(local.getItem('pingolin_note_session')!).verifiedAt).toBe(verifiedAt);
  });

  it('a plan that ended leaves with the next re-check', async () => {
    const me = await signedInHolding(['note']);
    meAnswer = { id: ME, who: me, entitled: [] };
    await authStore.recheckAccount();
    expect(authStore.subscriptionTier()).toBe('Free');
    expect(cachedPlan()).toEqual([]);
  });

  it('an unchanged plan writes nothing', async () => {
    const me = await signedInHolding(['note', 'track']);
    const before = local.getItem('pingolin_note_session');
    local.setItem('pingolin_note_session', `${before} `);
    meAnswer = { id: ME, who: me, entitled: ['note', 'track'] };
    await authStore.recheckAccount();
    expect(local.getItem('pingolin_note_session')).toBe(`${before} `);
  });

  it('an answer that does not state a list changes nothing', async () => {
    const me = await signedInHolding(['note']);
    for (const entitled of [undefined, null, 'note', [1], {}]) {
      meAnswer = { id: ME, who: me, entitled };
      await authStore.recheckAccount();
      expect(authStore.subscriptionTier()).toBe('Premium');
    }
    expect(cachedPlan()).toEqual(['note']);
  });

  it('a re-check that failed changes nothing', async () => {
    await signedInHolding(['note']);
    meAnswer = 'throw';
    await authStore.recheckAccount();
    meAnswer = { status: 503, json: false };
    await authStore.recheckAccount();
    expect(authStore.subscriptionTier()).toBe('Premium');
  });

  it('a late answer does not put back an older plan', async () => {
    const me = await signedInHolding([]);
    let release!: (answer: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise<Response>((resolve) => { release = resolve; }));
    const older = authStore.recheckAccount();

    meAnswer = { id: ME, who: me, entitled: ['note'] };
    await authStore.recheckAccount();
    expect(authStore.subscriptionTier()).toBe('Premium');

    release(json(200, {
      success: true,
      data: {
        id: ME,
        sharing_public_key: b64(me.box.publicKey),
        signing_public_key: b64(me.sign.publicKey),
        entitled_products: [],
      },
    }));
    await older;
    expect(authStore.subscriptionTier()).toBe('Premium');
    expect(cachedPlan()).toEqual(['note']);
  });

  it("another account's plan is never taken", async () => {
    await signedInHolding([]);
    authStore.adoptPlan({ id: OTHER, entitled_products: ['note'] });
    authStore.adoptPlan({ entitled_products: ['note'] });
    expect(authStore.subscriptionTier()).toBe('Free');
    expect(cachedPlan()).toEqual([]);
  });

  it('this account in another spelling is still this account', async () => {
    await signedInHolding([]);
    authStore.adoptPlan({ id: ME.toUpperCase(), entitled_products: ['note'] });
    expect(authStore.subscriptionTier()).toBe('Premium');
  });

  it('the tab of another account stops, and adopts nothing first', async () => {
    const me = await signedInHolding([]);
    meAnswer = { id: OTHER, who: me, entitled: ['note'] };
    await authStore.recheckAccount();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(authStore.subscriptionTier()).toBe('Free');
  });

  it('signed out, there is nobody to adopt it for', () => {
    authStore.adoptPlan({ id: ME, entitled_products: ['note'] });
    expect(authStore.subscriptionTier()).toBe('Free');
  });
});

describe("the portal's key hand-off names the account", () => {
  it('the invalidation of a handed key that does not open carries the account', async () => {
    const posted: { type?: string; account?: string }[] = [];
    const listeners = new Set<(e: { origin: string; data: unknown }) => void>();
    const portal = 'https://account.pingolindev.com';
    vi.stubGlobal('window', Object.assign((globalThis as { window: object }).window, {
      addEventListener: (type: string, fn: (e: { origin: string; data: unknown }) => void) => { if (type === 'message') listeners.add(fn); },
      removeEventListener: (type: string, fn: (e: { origin: string; data: unknown }) => void) => { if (type === 'message') listeners.delete(fn); },
    }));
    const reply = (data: unknown) => setTimeout(() => listeners.forEach((fn) => fn({ origin: portal, data })), 0);
    vi.stubGlobal('document', {
      createElement: () => ({
        setAttribute() {}, style: {}, parentNode: null,
        contentWindow: {
          postMessage: (m: { type?: string; account?: string }) => {
            posted.push(m);
            // The portal hands over a key that opens nothing here, then confirms
            // the invalidation.
            if (m.type === 'pingolin-ck-request') reply({ type: 'pingolin-ck', ck: b64(sodium.randombytes_buf(32)), blobId: 'blob' });
            if (m.type === 'pingolin-ck-invalidate') reply({ type: 'pingolin-ck-invalidated' });
          },
        },
        addEventListener: (type: string, fn: () => void) => { if (type === 'load') setTimeout(fn, 0); },
      }),
      body: { appendChild() {} },
    });
    const serve = fetchMock.getMockImplementation()! as (url: string, init?: RequestInit) => Promise<Response>;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes('/auth/client-key')) {
        return json(200, { success: true, data: {
          encrypted_private_key: b64(sodium.randombytes_buf(48)), encrypted_private_key_nonce: b64(sodium.randombytes_buf(24)),
        } });
      }
      return serve(url, init);
    });
    meAnswer = { id: ME, who: identity() };
    await runCheckAuth();
    const invalidations = posted.filter((m) => m.type === 'pingolin-ck-invalidate');
    expect(invalidations.length).toBeGreaterThan(0);
    expect(invalidations.every((m) => m.account === ME)).toBe(true);
  });

  it('the key request carries the account', async () => {
    const posted: unknown[] = [];
    vi.stubGlobal('document', {
      createElement: () => {
        const frame = {
          setAttribute() {}, style: {}, parentNode: null,
          contentWindow: { postMessage: (m: unknown) => { posted.push(m); } },
          addEventListener: (type: string, fn: () => void) => { if (type === 'load') setTimeout(fn, 0); },
        };
        return frame;
      },
      body: { appendChild() {} },
    });
    const me = identity();
    meAnswer = { id: ME, who: me };
    await runCheckAuth();
    const requests = posted.filter((m) => (m as { type?: string }).type === 'pingolin-ck-request');
    expect(requests.length).toBeGreaterThan(0);
    expect(requests.every((m) => (m as { account?: string }).account === ME)).toBe(true);
  });
});

describe("the note server's 409", () => {
  it('stops the tab once: wipe, one reload, and no request after it', async () => {
    await signedInAsMe();
    fetchMock.mockImplementationOnce(async () => json(409, { success: false, error_code: 'account_mismatch' }));
    const r = await api.apiRequest('/api/v1/items', { method: 'POST', body: {} });
    expect(account.isAccountStop(r)).toBe(true);
    expect((r as { status?: number }).status).toBeUndefined();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(crypto.isCryptoReady()).toBe(false);

    const calls = fetchMock.mock.calls.length;
    await api.apiRequest('/api/v1/items');
    await authStore.checkAuth();
    expect(fetchMock.mock.calls.length).toBe(calls);
    expect(reload).toHaveBeenCalledTimes(1);
    // Nothing resumed from the cached session either: the tab stays stopped.
    expect(authStore.isOffline()).toBe(false);
    expect(account.getTabAccount()).toBeNull();
  });
});

describe('the offline resume', () => {
  function cacheSession(id: string, who: Identity | null) {
    local.setItem('pingolin_note_owner', id);
    local.setItem('pingolin_note_session', JSON.stringify({
      id, email: 'me@example.test', verifiedAt: Date.now(),
      ...(who ? { sharing_public_key: b64(who.box.publicKey), signing_public_key: b64(who.sign.publicKey) } : {}),
    }));
  }

  it("resumes with this tab's keys when they are the recorded account's", async () => {
    const me = identity();
    cacheSession(ME, me);
    keep(me, ME);
    meAnswer = 'throw';
    await runCheckAuth();
    expect(authStore.isOffline()).toBe(true);
    expect(account.getTabAccount()).toBe(ME);
    expect(crypto.isCryptoReady()).toBe(true);
  });

  it("wipes keys that are not the recorded account's, and stays locked", async () => {
    cacheSession(ME, identity());
    keep(identity());
    meAnswer = 'throw';
    await runCheckAuth();
    expect(authStore.isOffline()).toBe(true);
    expect(crypto.isCryptoReady()).toBe(false);
    expect(session.getItem('pingolin_note_sharing_priv')).toBeNull();
  });

  it("wipes a set whose signing key is not the recorded account's", async () => {
    const me = identity();
    cacheSession(ME, me);
    keep({ box: me.box, sign: identity().sign }, ME);
    meAnswer = 'throw';
    await runCheckAuth();
    expect(authStore.isOffline()).toBe(true);
    expect(crypto.isCryptoReady()).toBe(false);
  });

  it("with no recorded owner, what older builds kept is deleted, not adopted", async () => {
    const me = identity();
    cacheSession(ME, me);
    local.removeItem('pingolin_note_owner');
    local.setItem('pingolin_note_gen_floor', '{"n1":3}');
    keep(me, ME);
    meAnswer = 'throw';
    await runCheckAuth();
    expect(authStore.isOffline()).toBe(true);
    expect(local.getItem(`pingolin_note_gen_floor.${ME}`)).toBeNull();
    expect(local.getItem('pingolin_note_gen_floor')).toBeNull();
  });

  it('brings the plan back, so a paying account does not read as free offline', async () => {
    const me = identity();
    cacheSession(ME, me);
    const cached = JSON.parse(local.getItem('pingolin_note_session')!);
    local.setItem('pingolin_note_session', JSON.stringify({ ...cached, entitled_products: ['note'] }));
    meAnswer = 'throw';
    await runCheckAuth();
    expect(authStore.isOffline()).toBe(true);
    expect(authStore.subscriptionTier()).toBe('Premium');
  });

  it.each([
    [[{ status: 'active', product_slug: 'note' }], 'Premium'],
    [[{ status: 'trialing', product_slug: 'note' }], 'Premium'],
    [[{ status: 'canceled', product_slug: 'note' }], 'Free'],
    [[{ status: 'active', product_slug: 'track' }], 'Free'],
    [[], 'Free'],
    [undefined, 'Free'],
  ])('a session cached by an older build: %j reads as %s', async (subscriptions, tier) => {
    const me = identity();
    cacheSession(ME, me);
    const cached = JSON.parse(local.getItem('pingolin_note_session')!);
    local.setItem('pingolin_note_session', JSON.stringify({ ...cached, subscriptions }));
    meAnswer = 'throw';
    await runCheckAuth();
    expect(authStore.subscriptionTier()).toBe(tier);
  });

  it('a session cached before the keys were recorded restores no keys', async () => {
    const me = identity();
    cacheSession(ME, null);
    keep(me, ME);
    meAnswer = 'throw';
    await runCheckAuth();
    expect(authStore.isOffline()).toBe(true);
    expect(crypto.isCryptoReady()).toBe(false);
  });
});
