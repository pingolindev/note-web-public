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
 * A browser tab's own session refresh, for an /auth/me denial that one cures.
 *
 * The access cookie can be gone or refused while the session lives. On a
 * session that never times out it lasts a day and the refresh cookie 30 days
 * (auth `PERPETUAL_ACCESS_TOKEN_TTL`, `session_cookie_pair`). And a refresh by
 * another of our pages (Track web, the account portal) moves the session to a
 * new access token and revokes the old one: when its reply never reaches this
 * browser (that page closed or left meanwhile), the browser keeps the revoked
 * one. Either way /auth/me answers a JSON 401 until something refreshes. So a
 * 401 here is not yet a sign-out. Taken for one, it would wipe the browser's
 * copy of the account (the settings, the decrypted cache, edits not yet
 * synced) and reload, only for the portal to refresh the session and hand the
 * key back without asking anything. This page refreshes first, as Track web
 * and the portal do on a 401.
 *
 * In a browser only. Inside the Note apps the app holds the refresh token and
 * re-seeds the page's cookie; a refresh from the page would rotate the app's
 * session under it (stores/auth.ts, SHELL_DENIAL_RETRY_MS).
 */

import { accountFetch, AccountMismatchError } from './account';
import { classifyFailure } from './offlineSession';

/** The refresh route, on this page's own origin (the auth proxy), where the
 *  refresh cookie's Path sends it. */
export const SESSION_REFRESH_URL = '/api/v1/auth/refresh';

/** One refresh at a time across this origin's tabs (Track web and the portal
 *  serialise theirs the same way, each under its own name). */
export const SESSION_REFRESH_LOCK = 'pingolin-note-session-refresh';

/**
 * What a refresh proved:
 *  - `refreshed`: the session is alive and the browser holds a new access cookie;
 *  - `refused`: auth refused it in JSON (revoked, expired, unknown, no refresh
 *    cookie at all): the session has ended, unless another tab has just moved
 *    it on, which the /auth/me read after it tells;
 *  - `unknown`: no answer, or one that is not auth's (an outage, an edge page).
 *
 * A refresh refused because the page holds another account's state (409
 * `account_mismatch`) is not an outcome: accountFetch has begun the stop and
 * throws AccountMismatchError.
 */
export type RefreshOutcome = 'refreshed' | 'refused' | 'unknown';

let inFlight: Promise<RefreshOutcome> | null = null;

/** Refresh the session: one at a time in this tab, joined while one is on its way. */
export function refreshSession(): Promise<RefreshOutcome> {
  if (!inFlight) {
    inFlight = serialized(postRefresh).finally(() => {
      inFlight = null;
    });
  }
  return inFlight;
}

async function serialized(run: () => Promise<RefreshOutcome>): Promise<RefreshOutcome> {
  const locks = (globalThis as { navigator?: { locks?: LockManager } }).navigator?.locks;
  if (locks?.request) return await locks.request(SESSION_REFRESH_LOCK, run);
  return await run();
}

async function postRefresh(): Promise<RefreshOutcome> {
  let response: Response;
  try {
    // accountFetch names the tab's account once one is confirmed: auth compares
    // it with the session the refresh cookie opens, under its row lock, and
    // refuses another account's with 409, which stops this tab.
    response = await accountFetch(SESSION_REFRESH_URL, { method: 'POST', credentials: 'include' });
  } catch (e) {
    if (e instanceof AccountMismatchError) throw e;
    return 'unknown';
  }
  // Read the answer off: an unread reply stays open in the browser. The tokens
  // in it are the cookies' copies, and nothing here keeps them.
  await response.text().catch(() => '');
  if (response.ok) return 'refreshed';
  return classifyFailure({
    status: response.status,
    contentType: response.headers.get('content-type'),
  }) === 'denied'
    ? 'refused'
    : 'unknown';
}
