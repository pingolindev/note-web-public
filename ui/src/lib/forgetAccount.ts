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
 * The web editor's "forget this account" route: /forget-account#r=<receipt>.
 *
 * After the auth server erases an account, the portal sends the browser once
 * through the web apps' routes (the erasure chain): the portal, then the Track
 * web app's route, then this one, then the portal's /login. Each deletes the
 * erased account's data from this browser, and nothing else. The receipt
 * (lib/erasureReceipt.ts) is the auth server's signed word that the account
 * is gone.
 *
 * This runs before anything signs in (index.tsx): the erased account's session
 * is already gone, and the ordinary no-session start wipes every account's
 * data here, which this must not do.
 *
 * It never touches another account's data, the account signed in now, the
 * cookie, another account's push subscription, or the display settings. It
 * goes on to a fixed next hop derived from this page's own exact host, whether
 * or not the receipt verified; no URL is ever taken from the request.
 */
import { forgetAccountStores, forgetLegacyStores, tryCanonicalAccountId } from './account';
import { forgetAccountCache, forgetLegacyCache } from './noteDb';
import { deleteRekeyDb } from './rekeyStore';
import { forgetLegacyPinnedKeys, forgetPinnedKeys, wipeTabState } from './crypto';
import { verifyErasureReceipt, verifyErasureReceiptHalf } from './erasureReceipt';

/** The next hop, by this page's exact host: the portal's /login, which shows
 *  its own one-time notice. Anywhere else (a local dev server) goes to '/'. */
export const NEXT_HOP: Readonly<Record<string, string>> = {
  'note.pingolin.com': 'https://account.pingolin.com/login',
  'note.pingolindev.com': 'https://account.pingolindev.com/login',
};

/**
 * The receipt keys, [current, previous] (the auth server's receipt-signing
 * public keys) by this page's exact host, never by anything in the receipt.
 * A host whose list is empty verifies nothing, so nothing is deleted there.
 */
export const RECEIPT_KEYS_HEX: Readonly<Record<string, readonly string[]>> = {
  'note.pingolin.com': [],
  // Dev: the development auth server's receipt-signing public key.
  'note.pingolindev.com': ['30d1d7e73d60a9891667d74cb76713d32b835735ff9e2af08054fdd2051f1979'],
};

/**
 * The receipt keys' second halves, ML-DSA-65 public keys (hex, 1952 bytes),
 * [current, previous], by this page's exact host. With any for the host, a receipt
 * needs its signature's ML-DSA half (the fragment's `m`), verifying under one of
 * them; with none, the half is not asked for.
 * Dev's key: SHA-256 c676d7e2…
 */
export const RECEIPT_MLDSA_KEYS_HEX: Readonly<Record<string, readonly string[]>> = {
  'note.pingolin.com': [],
  'note.pingolindev.com': [
    '24fcdd455e36e9e0e17d993d1a60e23f914c9585945350c6e7bde4d0cce2148a7774e120faefcb3a334783b6ab21ec2ea724c1d699043b5d9d96c9ebe5db45ce0b39859c32228c23bc2e22449037cbfc974025ce3316de39ca0a5af3c2e1750c2c4b1f8177891eaa1f069610e581e7ce83844df59967c1bd0541c5eb33307d8bcbb802e8dd82d3c5e84c50769337d027d0dc0eb0ed726d0b4e20f0a238aeacf6022b3e28f272adcb657bae4a26bb78af42968487f55e1d163810790bfadf5941ab07957ee7bb3ae495e64d583bbbcb7120cab7fd6023eba4acd9bc6f5b69eda7b5eac708084a1c85e7ee2c2c2209d43e3a62ece49634b65d3b31a80e7b1513e4fced7ccb8c234beb57950355e69e9d77c6aeaa515194bcd9fada7c3bf747df79f3868f2734d4be2c2bca2abf0d2beac05fc0adb0fdcb8c6d8d9e398921cec7a7190e68d267cdbac44b66b58dce745858298fd0675aa09fe8c3e6c0493d6c8e70161e0950f836e00e4a75b88d3c8c02a37c832fa6c1fdee1b0c117ce162ee1e963e033c5c16e13c7bcc980266a4f917faf10e9eb9e5d89d8fbea0166947fffeeec16e47d514b2b9888d39b1be131278df446ce8aa9b1b681c4f248c895c881b7b45a989864ba963ef26a386a6183cae3c3af651a2844e8f226476822fa4b615558c43f0d0b3de036e22cd647e2bc5b164103c34da48f96cc13d4b67b6eea480c772ac67b77f4f3b268e6a7e7618581448dba238bdcc04c5680896178595d64bd833e95641df99a564272f7f8e058e74ef45ccb038017f105500aa74119754b7619c994197be04b0f47a0ced2e8d08aa5ce25adb027ce83c68e499acb83d33bbd4a8ad4ae8d349c88bdf453b36446eb91fb8f50e40290a16ca10db14786d128e7994276bc68b4d0c9895ae83b313907b25ec91947624aa5cbb7a412fac845b361161ff835169f31513c34e13195ea530f79822b5456acb329f147dfb459298b0e8f7d8024366d7bcd86868d34b0bc5807b5b4a6a0664d40a0f85c565d133cf0d9015064e630d7630be9ad9cbf436ba0bd870e9f337623be2672e8358465fbd04f579ef9b89d1d1dcabf95c901463bc7e1622dcd963b6a98c2fbd7c243abc247ee495f59315dc7d91a68d7e4708df371e4da281eb379a1b5f0f833f6f22e5179af8e534e95edca9c7bf032edca8be79dc202e455e632949256ecdd73893552bfb10a6d861c5f99b676f2dff88d3bdced49e0f8697a6a41d0cafe772d39a963da2628af6713dce803c0a40b4a40ccd16cedd7570d6e2ec0173896d55c081a5451e20fa351bdfe2979c2b30450280bf91d72227a493d516f7c27c816c5ed950bc807551ff63ae72f193f93f62f32c0f1d39d8d5b95b9fd289fa4fb4c014e15d92b3826ec87d29cc8db44c97861035639680095583926be5f08b48430e08390879e69c38142644e4cf32504305da01eef19115b9da4d9a71bdb9e78abea01be9d92ee6417e454d98a1f49dd95cfd1ee889fbb296fa4b2ff9fefe3967686a61c8585f147c19230b30de49052f4427b25009a9053e87fb3abb346653039b60e176fa24b906ffbf5f25e43f62bf43b314ee3d4fad8c17d602126ea65b38703eb71ddb50bbe50269d41319a6ab1b968f5614d8b1b3c5bf851e3d233577eeb636278713c182ffbb8bb00ebc4285b5fa7542d7926245a64e2beafa12fed6372ba71e0c7a9713870cba9230e418c856d7a37b122469cea8bc485acd34f5a878129357324feb5a5899ad450ab6f370e35dba28d51e94319a4cc822b6cf2f0e4ca4574e4943edd88200b74d1a7a59ab9d51e88b1cd5aeb28b023b66a8b65ee3ba62b167d710e6862a2455a7311788196c6a2f790ea6dc8b6f388de07ed06693713f4b3a4f3ef79d213761dc55a453a66abdff443ffc2e9fdccc0a2af6c432e9ed9aeda9e12e4c3318991955f620d79a55170398d89043f9ab5d3e8fb665048f15c927288c448fdf78516e5a2b00344ac43e730fb64acad736c1d0cae73857b738271834a1f3ff9bc4973c33a1a4232a5f4874b19572811225dae73ea2f152e1ac3519570987bbf89f24e9bb3fbf39d12147eb9b66127221492c4c649dd1a9c40fe3e82ad36a773c1914b53bfc9133d03b689e31b262ba6a675259c964c287cd424a51375fddd5f1b2cb5ee1e917463240a45fde2147ea7ed7e31030eb42a0682a8b23b28cac2c2516bc0da2cb065418ed811b3f3ec478f3f19ecc150782e963f7d22dbc84e92345ba86d7b756a3478322899db9a4fe1d6ebb4bb9626dec092b0624d9340a0bdec36591d634e5318d83851abb096000c2e76c903aba6f517dd989ae8703e5cec638eb9d27c817870389cae1c0f243b3d047499b98379d6bd46f57c8cbb7ee15f3ade76ad3635a63ba7e714a00e7e9413c772e835332f5de8b798218af0deeedc7dc92e61ae44ef2c647ef4eb847fab97b8c53946473853292ebb14ac079a723269a1f2fdfa69bb9ba55d201ee2d4240bdc210fceb1d99fea5224e5d07643275fe659a0b16c6520885cd0d66646f3c597fe8b32ee1fd31f4abfa40403c2aac43b2b3d7947204da6454b3f5e8be6c1d41345532502ae7197df70d72aaf1abfe0586187c900284932ac957f0ad999305c671e1ec461e8b7666efb5a30996a7171c0ca9b0f8efc9f52cefa77efd73a0e84ebdfb61fede89de60710076cac8e5d8067e8e6f42beccabed05bc8ab0e92ed33252a592434792a13da15191b21f5486793658',
  ],
};

// Account records kept outside the per-account stores. Literals, as in
// crypto.clearKeys: stores/auth.ts OWNER_KEY and SESSION_KEY_NAME, crypto.ts
// SESSION_ACCOUNT, webPush.ts STORED_ENDPOINT_KEY.
const OWNER_KEY = 'pingolin_note_owner';
const CACHED_SESSION_KEY = 'pingolin_note_session';
const TAB_ACCOUNT_KEY = 'pingolin_note_tab_account';
const PUSH_ENDPOINT_KEY = 'pingolin_note_push_endpoint';

/** The receipt, when the fragment is exactly `#r=<receipt>`; else null. */
export function receiptFromFragment(hash: string): string | null {
  // The receipt signature's ML-DSA half may follow it (`&m=`; halfFromFragment).
  const m = /^#r=([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)(?:&m=[A-Za-z0-9_-]+)?$/.exec(hash);
  return m ? m[1] : null;
}

/** The receipt signature's ML-DSA half, as the fragment carries it after the receipt, or null. */
export function halfFromFragment(hash: string): string | null {
  const m = /^#r=[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+&m=([A-Za-z0-9_-]+)$/.exec(hash);
  return m ? m[1] : null;
}

/** Its push subscription, only when it is the one recorded for this account. */
async function unsubscribeRecordedPush(account: string): Promise<void> {
  const recorded = localStorage.getItem(`${PUSH_ENDPOINT_KEY}.${account}`);
  if (!recorded || typeof navigator === 'undefined' || !navigator.serviceWorker) return;
  const find = (async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager?.getSubscription();
    if (sub && sub.endpoint === recorded) await sub.unsubscribe();
  })();
  // A worker that never answers must not hold the chain up.
  await Promise.race([find.catch(() => {}), new Promise((r) => setTimeout(r, 2000))]);
}

/** Delete `account`'s data from this browser, and nobody else's. */
export async function forgetAccountData(account: string): Promise<void> {
  // What older builds kept once per browser, with no id (the cache database
  // with its plaintext queue, the stores, the pin blob, a tab's keys), is this
  // account's only when the browser recorded it as the owner. Read that before
  // anything is removed. Anyone else's, or nobody's, stays for the next
  // sign-in's rule.
  let ownsLegacy = false;
  try {
    ownsLegacy = tryCanonicalAccountId(localStorage.getItem(OWNER_KEY)) === account;
  } catch { /* storage unavailable: nothing to own */ }
  try {
    await unsubscribeRecordedPush(account);
  } catch { /* best effort: the server side is erased already */ }
  forgetAccountStores(account);
  forgetPinnedKeys(account);
  // Its removal jobs, which a sign-out keeps (rekeyStore): an erasure takes them.
  await deleteRekeyDb(account).catch(() => {});
  if (ownsLegacy) {
    forgetLegacyStores();
    forgetLegacyPinnedKeys();
  }
  try {
    if (ownsLegacy) localStorage.removeItem(OWNER_KEY);
    const cached = JSON.parse(localStorage.getItem(CACHED_SESSION_KEY) ?? 'null') as { id?: unknown } | null;
    if (cached && tryCanonicalAccountId(cached.id) === account) localStorage.removeItem(CACHED_SESSION_KEY);
  } catch { /* a cached session that does not parse names nobody */ }
  try {
    // This tab's keys: recorded as the account's, or recorded as nobody's on a
    // browser the account owned.
    const tabAccount = sessionStorage.getItem(TAB_ACCOUNT_KEY);
    if (tryCanonicalAccountId(tabAccount) === account || (tabAccount === null && ownsLegacy)) wipeTabState();
  } catch { /* storage unavailable */ }
  await forgetAccountCache(account);
  if (ownsLegacy) await forgetLegacyCache();
}

interface Page {
  location: Pick<Location, 'hash' | 'hostname' | 'pathname' | 'replace'>;
  history: Pick<History, 'replaceState'>;
}

/**
 * The route. The fragment is stripped first, before anything else runs, so the
 * receipt never stays in the address bar or the history.
 */
export async function runForgetAccount(
  page: Page,
  opts: {
    nowSecs?: () => number;
    keysByHost?: Readonly<Record<string, readonly string[]>>;
    mldsaKeysByHost?: Readonly<Record<string, readonly string[]>>;
  } = {},
): Promise<void> {
  const receipt = receiptFromFragment(page.location.hash);
  const half = halfFromFragment(page.location.hash);
  page.history.replaceState(null, '', page.location.pathname);
  const host = page.location.hostname;
  try {
    if (receipt) {
      const sodium = (await import('libsodium-wrappers')).default;
      await sodium.ready;
      const keys = ((opts.keysByHost ?? RECEIPT_KEYS_HEX)[host] ?? []).map((hex) => sodium.from_hex(hex));
      const now = (opts.nowSecs ?? (() => Math.floor(Date.now() / 1000)))();
      const verdict = verifyErasureReceipt(sodium, receipt, keys, now);
      // With ML-DSA keys for this host, the signature's ML-DSA half too.
      const mldsaHex = (opts.mldsaKeysByHost ?? RECEIPT_MLDSA_KEYS_HEX)[host] ?? [];
      const pairs = verdict.ok && mldsaHex.length > 0
        ? verifyErasureReceiptHalf(sodium, receipt, half, mldsaHex.map((hex) => sodium.from_hex(hex)), (await import('./pqSign')).mlDsaVerify)
        : ({ ok: true } as const);
      if (verdict.ok && pairs.ok) await forgetAccountData(verdict.sub);
      else console.warn(`[note/forget] receipt refused (${verdict.ok ? (pairs as { refused: string }).refused : verdict.refused}); nothing deleted`);
    } else {
      console.warn('[note/forget] no receipt; nothing deleted');
    }
  } catch (e) {
    console.warn('[note/forget] could not finish; going on', e);
  }
  page.location.replace(NEXT_HOP[host] ?? '/');
}
