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
 * "Don't show again" for the notice about notes locked by a password reset.
 *
 * The notice about notes lost after a password reset can be dismissed
 * for good. It is persistent on purpose (a reminder that vanishes is
 * how the recovery key gets thrown away), so it hides only for the
 * notes it was dismissed for: a later reset that locks other notes is
 * a new loss, and the notice comes back for it. Restoring stays where
 * the notice points (Account → Settings), dismissed or not.
 *
 * Kept per account on this device, as the shares inbox keeps what was seen.
 */
export const LOCKED_NOTICE_HIDDEN_KEY = 'pingolin_note_locked_notice_hidden';

/** The stored ids; anything unreadable counts as nothing dismissed. */
export function parseHidden(raw: string | null): Set<string> {
  if (!raw) return new Set();
  try {
    const v = JSON.parse(raw);
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

/** Shown while any locked note has not been dismissed. */
export function lockedNoticeShows(locked: ReadonlySet<string>, hidden: ReadonlySet<string>): boolean {
  for (const id of locked) if (!hidden.has(id)) return true;
  return false;
}
