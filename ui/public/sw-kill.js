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
 * The kill switch: shipped in every build, unused until it is routed.
 *
 * A service worker's cache is per device, survives deploys, and can't be purged
 * from the server. If a build ever fills it with something wrong, this worker
 * takes over, deletes every cache, unregisters itself, and reloads the pages the
 * old worker controlled, so they come back from the network with no worker.
 *
 * To use it, change one routing line in the web server. With nginx:
 *
 *     location = /sw { try_files /sw.js =404; }
 *  →  location = /sw { try_files /sw-kill.js =404; }
 *
 * The app registers the worker at `/sw`, so whatever the server serves there is
 * the worker. Nothing is written into this file at build time, so the build
 * can't fail on it, and the tests that read sw.js stay as they are.
 *
 * No `clients.claim()`, and only controlled clients are reloaded. A version that
 * claimed them and reloaded uncontrolled ones too would loop forever in any
 * browser with `WindowClient.navigate`: the reload lands on a page with no
 * registration, the app registers `/sw` again when it starts, this worker
 * installs, claims that page and reloads it.
 *
 * Without claim(), the Activate algorithm still hands this worker every client
 * the old worker controlled. Those are the pages that need reloading, and
 * `matchAll({ type: 'window' })` returns exactly them. A page that registers this
 * worker after the reload is never controlled by it, so it is not reloaded
 * again. Its install and activate clear the caches and unregister once more,
 * which changes nothing.
 *
 * `skipWaiting` is right here and only here: this worker should take over at
 * once, and it has no install work to wait for.
 *
 * A browser fetches the worker script again on navigation and on
 * `registration.update()`. The app calls update() whenever it becomes visible
 * again (offlineShell.ts), so a page that stays open picks this up the next time
 * it is shown. WebKit has no `WindowClient.navigate`: there the caches and the
 * registration go, and the open page runs until its next load.
 */
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    try {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    } catch { /* storage unavailable: nothing to delete */ }
    // Controlled clients only, the ones the old worker had. The header says
    // why claim() and includeUncontrolled would loop forever.
    let clients = [];
    try {
      clients = await self.clients.matchAll({ type: 'window' });
    } catch { /* fine */ }
    try {
      await self.registration.unregister();
    } catch { /* fine */ }
    for (const c of clients) {
      if (typeof c.navigate === 'function') {
        try { await c.navigate(c.url); } catch { /* not reloadable */ }
      }
    }
  })());
});
