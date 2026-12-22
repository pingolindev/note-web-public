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
 * What Note says when notes are locked. Pure, so the words are testable.
 *
 * Two different locks, two different remedies:
 *  - the tab has no keys at all (keysUnavailableCopy): unlock at the account
 *    portal, where a sign-in hands the key back;
 *  - some of the account's own notes do not open with its current key
 *    (lockedNotesHeadline): an email password reset replaced the keypair, and
 *    the recovery key from before the reset restores them.
 *
 * The words are the locale files' (lib/i18n `locked.*`), read when asked for.
 */

import { t } from './i18n';

export type KeysUnavailableReason = 'not-federated' | 'no-server-key' | 'unreachable' | 'app';

const KEYS_UNAVAILABLE: Record<KeysUnavailableReason, () => { title: string; body: string }> = {
  'not-federated': () => ({ title: t('locked.tabTitle'), body: t('locked.tabBody') }),
  'no-server-key': () => ({ title: t('locked.browserTitle'), body: t('locked.browserBody') }),
  unreachable: () => ({ title: t('locked.unreachableTitle'), body: t('locked.unreachableBody') }),
  // The iOS shell keeps the keys in the app and hands this page only what it
  // needs; if it handed nothing, only the app can fix it.
  app: () => ({ title: t('locked.appTitle'), body: t('locked.appBody') }),
};

/** Whether the notice offers the portal's Unlock. Not in the iOS key-bridge
 *  shell: a portal sign-in hands keys to a browser tab, not to the app. */
export function offersPortalUnlock(reason: KeysUnavailableReason): boolean {
  return reason !== 'app';
}

export function keysUnavailableCopy(reason: KeysUnavailableReason): { title: string; body: string } {
  return KEYS_UNAVAILABLE[reason]();
}

/** The account portal's card that restores notes from before a reset. The
 *  anchor is the portal's; without it the link still lands on Settings. */
export const PRE_RESET_SETTINGS_PATH = '/settings#pre-reset-data';

export function lockedNotesHeadline(count: number): string {
  return t('locked.olderNotes', { count });
}

/** What restores them: the sentence after the headline. */
export function lockedNotesHowTo(): string {
  return t('locked.howTo');
}
