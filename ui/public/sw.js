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
 * Service worker for Pingolin Note: Web Push, and the offline app shell.
 *
 * ## Push
 *
 * The server sends an opaque push with no reminder text, since it can't read
 * the notes. The worker shows a generic "Reminder" that focuses or opens the
 * app, which then fetches the pending reminders over the normal authenticated
 * API and shows the real title and body from the decrypted note. No note
 * content is in the push.
 *
 * ## Offline shell
 *
 * Both phone apps are this web app too (Android's home screen is WebAppActivity
 * at the origin root, iOS's RootView renders WebShellView), so on iOS whether
 * the app opens offline is decided here.
 *
 * ## Where this runs
 *
 * The browser, and iOS, whose shell opts into App-Bound Domains: a WKWebView
 * that has not done so has no `navigator.serviceWorker` at all. Not the Android
 * shell: its `shouldInterceptRequest` offline path belongs to the WebView, and
 * a worker's own fetches pass it by, which would turn an instant captive-portal
 * answer into a network timeout. The app skips registration there
 * (offlineShell.ts, by the shell's user agent token).
 *
 * ## The rules
 *
 * The build is precached as one set. `install` fetches every asset of this
 * build and the document, verifies each, and only then stores them together.
 * The list of assets is made at build time and the document is fetched live, so
 * during a rolling deploy the two can disagree: hashed assets of build N from
 * the edge or the browser's HTTP cache, and an `index.html` (no-cache) of build
 * N+1 from a new server. `addAll` would accept that, and offline the document
 * would ask for chunks that are in neither the cache nor the network. So the
 * document must reference only assets in this build's list, or the install is
 * rejected and the previous worker stays in charge.
 *
 * Every precache fetch revalidates (`cache: 'no-cache'`) and is checked. An HTML
 * body the edge once served under an asset URL can sit in the browser's HTTP
 * cache for eight hours, and `addAll` would read it as it is. A conditional
 * request carries that entry's validators, which the real asset never matches,
 * so what arrives is the real asset or a 404. An unchanged hashed asset comes
 * back 304 and is reused, so a new build does not download about 4 MiB again on
 * each device. No credentials are sent, and any entry but the document that
 * arrives as `text/html` is refused: this cache can't be purged from the server.
 *
 * `/api/` is never cached: its answers belong to one account, and a shared
 * device would show them to the next one.
 *
 * Assets are cache-first, which is safe because their names hold a hash of
 * their content: `index-C0ffee.js` is that exact file or does not exist.
 *
 * Navigations are network-first, with a deadline. The document is the one URL
 * without a hash, so it is the one thing that can go stale, and the cache is
 * the fallback. Without a deadline, a connection that is up but dead (a captive
 * portal, say) would leave a blank page for minutes. If the document is cached,
 * the network gets NAV_TIMEOUT_MS to answer. A 5xx also falls back to the cached
 * shell, which can still open notes from IndexedDB. A 3xx or 4xx passes through.
 * With nothing cached, the network's answer is returned whatever it is.
 *
 * No `skipWaiting`, and `clients.claim()` only on a first install. Taking over a
 * running page would have it execute build N while the worker serves build N+1:
 * a lazy chunk of N is then in no cache, and the server has only N+1. On a first
 * install the page normally runs the build being cached. A deploy landing
 * between the page's load and the worker's own fetch is the exception, and that
 * page would meet a 404 on its next lazy chunk without a worker too.
 *
 * `activate` deletes every other cache, unless a newer worker is mid-install.
 * Whatever a bad build put on a device is gone the next time a good one loads.
 * An install for N+1 can be running while N activates, and N leaves the cache
 * it is filling alone.
 *
 * A failed install leaves no cache behind. `caches.open` creates the name before
 * anything is stored, and an empty leftover would make the next activate think a
 * previous build existed and skip the first-install claim.
 *
 * ## The kill switch
 *
 * A service worker's cache is per device, survives deploys, and can't be purged
 * from the server. `public/sw-kill.js` ships in every build, unused. To use it,
 * have the web server answer `/sw` with `/sw-kill.js` instead of `/sw.js`: one
 * routing line, no code change. The app registers at `/sw`, so whatever is
 * served there is the worker; sw-kill.js clears every cache, unregisters, and
 * reloads the open pages.
 *
 * ## Logout
 *
 * Browser: `clearOfflineCaches()` runs from `clearLocalCache()`, which leaves
 * nothing behind for another account. It drops the caches and keeps the
 * registration: the push subscription hangs off the registration and is the
 * account's, so sign-out unsubscribes that instead. iOS: `teardown()` calls
 * `removeData(ofTypes: allWebsiteDataTypes())`, which includes registrations and
 * cache storage. Android: never registered, nothing to clear.
 */

/* Replaced at build time by scripts/inject-sw-precache.mjs. The literals here
   are the development values, and they must be valid JavaScript as written:
   `vite dev` serves this file as it is, and ensurePushSubscription registers it
   there for anyone with notifications on. A bare `__PRECACHE_URLS__` would be a
   ReferenceError and the worker would not start. An empty list means install
   caches nothing and every fetch goes to the network, as it should there. */
const BUILD_ID = '__BUILD_ID__';
const PRECACHE = /** @type {string[]} */ ([] /* __PRECACHE_URLS__ */);

const CACHE_PREFIX = 'pingolin-note-';
const CACHE_NAME = `${CACHE_PREFIX}${BUILD_ID}`;
const DOCUMENT = '/index.html';

/**
 * The words of a push in each language the app has, a reminder's and a board
 * card's: the same strings as
 * `serviceWorker.*` in src/lib/i18n/locales (serviceWorkerWords.test.ts holds
 * the two together; the table is JSON between the markers so it can). The
 * worker cannot import the app's words and does not know the account's
 * language, so it follows the browser's languages, as the page does for an
 * account that never chose one. Chinese is Simplified only, as on the page.
 */
const REMINDER_WORDS = /* words */ {"en":{"title":"Reminder","body":"Tap to view your reminders","cardTitle":"A card was assigned to you","cardBody":"Tap to open the board"},"fr":{"title":"Rappel","body":"Touchez pour voir vos rappels","cardTitle":"Une carte vous a été attribuée","cardBody":"Touchez pour ouvrir le tableau"},"de":{"title":"Erinnerung","body":"Tippe, um deine Erinnerungen anzusehen","cardTitle":"Dir wurde eine Karte zugewiesen","cardBody":"Tippe, um das Board zu öffnen"},"es":{"title":"Recordatorio","body":"Toca para ver tus recordatorios","cardTitle":"Se te asignó una tarjeta","cardBody":"Toca para abrir el tablero"},"ja":{"title":"リマインダー","body":"タップしてリマインダーを表示","cardTitle":"カードが割り当てられました","cardBody":"タップしてボードを開く"},"ko":{"title":"리마인더","body":"탭하여 리마인더 보기","cardTitle":"카드가 할당되었습니다","cardBody":"탭하여 보드 열기"},"pt":{"title":"Lembrete","body":"Toque para ver seus lembretes","cardTitle":"Um cartão foi atribuído a você","cardBody":"Toque para abrir o quadro"},"zh":{"title":"提醒","body":"点按即可查看你的提醒","cardTitle":"你被分配了一张卡片","cardBody":"点按即可打开看板"}} /* /words */;

function reminderWords() {
  const nav = self.navigator;
  const tags = nav ? (nav.languages && nav.languages.length ? nav.languages : [nav.language]) : [];
  for (const tag of tags) {
    const parts = String(tag || '').replace(/_/g, '-').toLowerCase().split('-');
    if (parts[0] === 'zh' && parts.slice(1).some((p) => p === 'hant' || p === 'tw' || p === 'hk' || p === 'mo')) continue;
    if (Object.prototype.hasOwnProperty.call(REMINDER_WORDS, parts[0])) return REMINDER_WORDS[parts[0]];
  }
  return REMINDER_WORDS.en;
}
/** How long a navigation waits for the network when a cached document exists. */
const NAV_TIMEOUT_MS = 4000;

/**
 * Fetch every entry fresh, verify each, and only then store them all, with
 * checks `cache.addAll` does not make. Returns nothing; throws on the first
 * problem, leaving the cache untouched.
 */
async function precacheVerified(cache) {
  const responses = new Map();
  for (const url of PRECACHE) {
    // Through the HTTP cache with a conditional request ('no-cache'), and with
    // no cookies: an unchanged hashed asset comes back 304 and is reused, and a
    // wrong body kept under this URL never matches the real one's validators,
    // so it is replaced (see the header). The checks below run on whatever
    // arrives. 'reload' would be as safe and download everything every time.
    const res = await fetch(new Request(url, { cache: 'no-cache', credentials: 'omit' }));
    if (!res.ok || res.redirected) throw new Error(`precache: ${url} -> ${res.status}${res.redirected ? ' (redirected)' : ''}`);
    const type = (res.headers.get('content-type') || '').toLowerCase();
    if (url !== DOCUMENT && type.includes('text/html')) {
      throw new Error(`precache: ${url} is text/html — a fallback document under an asset URL`);
    }
    responses.set(url, res);
  }
  // The document must belong to this build: every asset it references has to
  // be in the list it was built with, or offline it would ask for chunks that
  // exist nowhere.
  const doc = responses.get(DOCUMENT);
  if (doc) {
    const html = await doc.clone().text();
    const referenced = new Set([...html.matchAll(/\/assets\/[^"'\s)]+/g)].map((m) => m[0]));
    const listed = new Set(PRECACHE);
    for (const ref of referenced) {
      if (!listed.has(ref)) throw new Error(`precache: document references ${ref}, which this build did not ship`);
    }
  }
  for (const [url, res] of responses) await cache.put(url, res);
}

self.addEventListener('install', (event) => {
  // No skipWaiting (see the header): a new build waits for the old page to go.
  if (!PRECACHE.length) return;
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    try {
      await precacheVerified(cache);
      // The cache can be deleted while it is being filled: a page that starts
      // with nobody signed in wipes the caches. A put onto a deleted Cache does
      // not reject, so the worker would activate with nothing, and offline would
      // not work in that browser until the next deploy. So the registry is asked,
      // not the handle. A failed install leaves the previous worker in charge,
      // and the next register() tries this build again.
      if (!(await caches.has(CACHE_NAME)) || !(await (await caches.open(CACHE_NAME)).match(DOCUMENT))) {
        throw new Error('precache: cache vanished during install');
      }
    } catch (err) {
      // Leave nothing behind: an empty cache of ours would count as a
      // "previous build" at the next activate and suppress the first-install
      // claim. The install itself still fails, so the old worker stays.
      await caches.delete(CACHE_NAME).catch(() => {});
      throw err;
    }
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    const ours = keys.filter((k) => k.startsWith(CACHE_PREFIX));
    const stale = ours.filter((k) => k !== CACHE_NAME);
    // A newer worker can be installing while this one activates; deleting
    // "stale" caches then would empty the one it is filling. Leave cleanup to
    // its own activate.
    if (!self.registration.installing) {
      await Promise.all(stale.map((k) => caches.delete(k)));
    }
    // First install only: there was no cache of ours before this one, so no
    // client can be running a different build. Claiming then is what makes the
    // app work offline after a single visit instead of two.
    if (stale.length === 0) await self.clients.claim();
  })());
});

/** Only this origin's requests are handled. */
function isOurs(url) {
  return url.origin === self.location.origin;
}

/** A cache lookup that cannot fail a request: storage errors read as a miss. */
async function cachedOrNull(key) {
  try {
    return (await caches.match(key, { cacheName: CACHE_NAME })) || null;
  } catch {
    return null;
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (!isOurs(url)) return;

  // Never the API: its answers belong to one account (see the header).
  if (url.pathname.startsWith('/api/')) return;

  // The document: network-first with a deadline, cache as the fallback.
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      const network = fetch(req);
      // Nothing cached: whatever the network says, however long it takes.
      const cached = await cachedOrNull(DOCUMENT);
      if (!cached) return network;
      const timer = new Promise((resolve) => setTimeout(() => resolve(null), NAV_TIMEOUT_MS));
      try {
        const res = await Promise.race([network, timer]);
        if (res === null) return cached;                 // deadline: dead link
        if (res.status >= 500) return cached;            // outage: shell beats error page
        return res;                                      // fresh document, or a real 3xx/4xx
      } catch {
        return cached;                                   // offline
      }
    })());
    return;
  }

  // Content-hashed assets: cache-first, because a hashed URL cannot go stale.
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith((async () => {
      const cached = await cachedOrNull(req);
      if (cached) return cached;
      return fetch(req);
    })());
  }
});

self.addEventListener('push', (event) => {
  let payload = { reminderId: null };
  try {
    if (event.data) payload = event.data.json();
  } catch {
    // A payload that can't be read still shows the generic notification.
  }

  // Silent "your notes changed elsewhere" tickle: don't show a notification,
  // just tell any open tab to pull. (A visible client lets us skip the
  // notification without penalty; a closed/hidden tab will catch up on its
  // next focus via the app's visibilitychange sync.)
  if (payload.kind === 'sync') {
    event.waitUntil((async () => {
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of clients) client.postMessage({ type: 'note-sync' });
    })());
    return;
  }

  // Content-free: the server never sees a note, so the words are the app's own.
  const words = reminderWords();
  // A card on a board given to this person:
  // which board is the note `refId`; which card and what it says, only the board knows.
  if (payload.kind === 'board_card') {
    const note = typeof payload.refId === 'string' && NOTE_ID.test(payload.refId) ? payload.refId : null;
    event.waitUntil(self.registration.showNotification(words.cardTitle, {
      body: words.cardBody,
      tag: note ? `board-card-${note}` : 'board-card',
      icon: '/favicon.png',
      badge: '/favicon.png',
      data: { kind: 'board_card', note },
    }));
    return;
  }
  const title = words.title;
  const options = {
    body: words.body,
    tag: payload.reminderId ? `reminder-${payload.reminderId}` : 'reminder',
    icon: '/favicon.png',
    badge: '/favicon.png',
    data: payload,
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

/** A note's id as the server sends one: the only thing of a push a click opens. */
const NOTE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  // A board card's notice opens its board; everything else opens the app.
  const data = event.notification.data || {};
  const target = data.kind === 'board_card' && typeof data.note === 'string' && NOTE_ID.test(data.note) ? `/note/${data.note}` : '/';
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of clients) {
      // Prefer an already-open tab on our origin
      if ('focus' in client) {
        if (target !== '/' && 'navigate' in client) await client.navigate(target).catch(() => {});
        return client.focus();
      }
    }
    if (self.clients.openWindow) {
      return self.clients.openWindow(target);
    }
  })());
});
