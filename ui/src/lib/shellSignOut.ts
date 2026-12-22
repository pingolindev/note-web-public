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
 * Sign-out inside the apps. Both shells name a scheme in
 * `window.__pingolinShellSignOut`; a navigation to it hands the sign-out to
 * the app, which asks with its own warning, sends what is waiting to sync,
 * ends the session and shows its own sign-in. The page's own logout() ends on
 * the account site's sign-in page, which inside an app would stay on screen
 * with the app still signed in.
 *
 * Every sign-out button in the page asks here first; logout() is for a
 * browser.
 */
export function shellSignOutScheme(): string | null {
  if (typeof window === 'undefined') return null;
  const scheme = (window as { __pingolinShellSignOut?: unknown }).__pingolinShellSignOut;
  return typeof scheme === 'string' && /^[a-z][a-z0-9+.-]*$/.test(scheme) ? scheme : null;
}

/** Hands the sign-out to the app when there is one; answers whether it did. */
export function signOutInShell(): boolean {
  const scheme = shellSignOutScheme();
  if (!scheme) return false;
  window.location.href = `${scheme}://go`;
  return true;
}
