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
 * Whether this page offers to make a board ("New board", the Boards chip).
 *
 * A board opens wherever one exists; only making one is held back where boards
 * are not released. The page decides by its own host, never by a build flag:
 * the same build serves a site and the phones that run it.
 * - The web: note.pingolindev.com (dev) and note.pingolin.com (prod).
 * - Note for iPhone loads its site (note-ios AppConfiguration `webBaseURL`;
 *   a Release build: https://note.pingolin.com).
 * - Note for Android serves the copy bundled in the APK at its site's own
 *   origin (`NOTE_API_BASE_URL`; the prod flavour: https://note.pingolin.com/;
 *   WebAppAssets keeps a request's origin), so that page sees the same host.
 * Anywhere else (a preview, a test host) only where `note-boards` is "on" in
 * this browser's localStorage.
 */

/** Whether boards can be made on the dev site and on localhost. */
export const BOARDS_ON_DEV = true;

/** Whether boards can be made on the production site, and so in both phone apps. */
export const BOARDS_ON_PROD = true;

const DEV_HOSTS = ['pingolindev.com', 'localhost', '127.0.0.1'];
const PROD_HOSTS = ['pingolin.com'];

const under = (host: string, domains: readonly string[]): boolean =>
  domains.some(d => host === d || host.endsWith(`.${d}`));

function onHost(host: string): boolean {
  return (BOARDS_ON_DEV && under(host, DEV_HOSTS)) || (BOARDS_ON_PROD && under(host, PROD_HOSTS));
}

export function boardsOffered(
  host: string = typeof location !== 'undefined' ? location.hostname : '',
  storage: Pick<Storage, 'getItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null,
): boolean {
  if (onHost(host)) return true;
  try {
    return storage?.getItem('note-boards') === 'on';
  } catch {
    return false;
  }
}
