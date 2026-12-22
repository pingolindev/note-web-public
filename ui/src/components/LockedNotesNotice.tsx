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

import { Component, Show, createSignal } from 'solid-js';
import { notesStore } from '../stores/notes';
import { getAccountUrl } from '../stores/auth';
import { PRE_RESET_SETTINGS_PATH, lockedNotesHeadline, lockedNotesHowTo } from '../lib/lockedCopy';
import { onTabAccountChange, scopedGetItem, scopedSetItem } from '../lib/account';
import { LOCKED_NOTICE_HIDDEN_KEY, lockedNoticeShows, parseHidden } from '../lib/lockedNoticeHidden';
import { t } from '../lib/i18n';

/** The locked notes this account said not to be told about again (lib/lockedNoticeHidden). */
const loadHidden = () => parseHidden(scopedGetItem(LOCKED_NOTICE_HIDDEN_KEY));
const [hidden, setHidden] = createSignal<ReadonlySet<string>>(loadHidden());
// Per account: read again once the tab's account is confirmed.
onTabAccountChange(() => setHidden(loadHidden()));

/**
 * Says that notes still exist when this browser cannot open them.
 *
 * An email password reset replaces the account keypair, and Note's vault key is
 * derived from it, so every note written before the reset stops opening at
 * once. The ciphertext is intact and the recovery key from before the reset
 * restores it, but skipping each unreadable note and showing the new-account
 * empty state would lead to the natural conclusion that "everything is gone",
 * and the recovery key that could bring it back would go in the bin.
 *
 * Persistent on purpose: the notes stay locked until the recovery key restores
 * them, and a reminder that vanishes is how the key gets thrown away. It goes
 * only when the person says so ("Don't show again"), and only for the notes it
 * was dismissed for: see lib/lockedNoticeHidden.
 */
const LockedNotesNotice: Component = () => {
  const count = () => notesStore.lockedOwnIds().size;
  const dismiss = () => {
    const ids = [...notesStore.lockedOwnIds()];
    // Hidden for this page either way; kept only when storage takes it.
    try { scopedSetItem(LOCKED_NOTICE_HIDDEN_KEY, JSON.stringify(ids)); } catch { /* quota or blocked */ }
    setHidden(new Set(ids));
  };
  return (
    <Show when={lockedNoticeShows(notesStore.lockedOwnIds(), hidden())}>
      <div class="notice-warning locked-notes-notice" role="status">
        <div>
          <strong>{lockedNotesHeadline(count())}</strong>{' '}{lockedNotesHowTo()}
        </div>
        <div class="locked-notes-actions">
          <a class="btn btn-sm locked-notes-action" href={`${getAccountUrl()}${PRE_RESET_SETTINGS_PATH}`}>
            {t('locked.openAccountSettings')}
          </a>
          <button class="btn btn-sm btn-secondary" onClick={dismiss}>{t('locked.dontShowAgain')}</button>
        </div>
      </div>
    </Show>
  );
};

export default LockedNotesNotice;
