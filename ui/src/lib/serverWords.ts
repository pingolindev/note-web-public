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

import { t } from './i18n';

/**
 * The page's own words for a refusal the server names by its code.
 *
 * The servers' `error` is English, and they are not to word errors for
 * languages; the `error_code` beside it is not words, so the page says it in
 * the language shown. apiClient puts these words in `error` for every answer
 * that names a code here; a code this page has no words for keeps the server's
 * text, as before. Callers that decide on a refusal read `error_code`, which
 * is left as it came. serverWords.test.ts holds every code here to the lists
 * the servers send from.
 */
export function wordsForCode(code: unknown): string | null {
  switch (code) {
    // the note server's codes
    case 'auth_not_authenticated':
    case 'auth_token_expired': return t('serverErrors.signedOut');
    case 'auth_forbidden': return t('serverErrors.notAllowed');
    case 'item_not_found': return t('serverErrors.itemNotFound');
    case 'item_not_owned':
    case 'share_permission_denied': return t('serverErrors.noWriteAccess');
    case 'quota_notes_exceeded': return t('notes.limitMessage');
    case 'quota_attachments_exceeded':
    case 'quota_storage_exceeded': return t('serverErrors.storageFull');
    // The free plan's sharing and reminders.
    case 'quota_shared_items_exceeded': return t('serverErrors.sharedNotesLimit');
    case 'quota_share_recipients_exceeded': return t('serverErrors.sharePeopleLimit');
    case 'quota_active_reminders_exceeded': return t('serverErrors.reminderLimit');
    case 'premium_required_notebook_sharing': return t('share.notebookPremium');
    case 'subscription_required': return t('serverErrors.premiumNeeded');
    case 'share_not_found':
    case 'share_link_expired': return t('serverErrors.shareNotFound');
    case 'share_invite_limit_reached': return t('serverErrors.inviteLimit');
    case 'share_taken_down': return t('serverErrors.takenDown');
    case 'reminder_not_found': return t('serverErrors.reminderNotFound');
    case 'reminder_limit_reached': return t('serverErrors.reminderLimit');
    case 'attachment_not_found': return t('serverErrors.attachmentNotFound');
    case 'attachment_upload_failed': return t('attachments.uploadFailedTryAgain');
    case 'notebook_not_found': return t('serverErrors.notebookNotFound');
    case 'validation_payload_too_large': return t('serverErrors.tooLarge');
    case 'rate_limit_exceeded': return t('serverErrors.tooManyRequests');
    case 'parent_approval_needed': return t('serverErrors.parentApprovalNeeded');
    case 'server_internal_error':
    case 'server_database_error':
    case 'server_unavailable': return t('serverErrors.serverTrouble');
    // auth's parent-approval refusals
    case 'not_awaiting_parent': return t('serverErrors.notAwaitingParent');
    case 'code_invalid': return t('family.codeInvalid');
    case 'already_redeemed': return t('serverErrors.alreadyRedeemed');
    case 'invalid_request': return t('serverErrors.invalidRequest');
    case 'not_old_enough': return t('serverErrors.notOldEnough');
    case 'terms_outdated': return t('serverErrors.termsOutdated');
    case 'rate_limited': return t('serverErrors.tooManyTries');
    case 'parent_email_invalid': return t('serverErrors.parentEmailInvalid');
    case 'not_approved': return t('serverErrors.notApproved');
    case 'guardian_held': return t('serverErrors.guardianHeld');
    case 'approval_too_old': return t('serverErrors.approvalTooOld');
    default: return null;
  }
}

/** Every code wordsForCode words, for the tests. */
export const WORDED_CODES = [
  'auth_not_authenticated', 'auth_token_expired', 'auth_forbidden', 'item_not_found', 'item_not_owned',
  'share_permission_denied', 'quota_notes_exceeded', 'quota_attachments_exceeded', 'quota_storage_exceeded',
  'quota_shared_items_exceeded', 'quota_share_recipients_exceeded', 'quota_active_reminders_exceeded',
  'premium_required_notebook_sharing',
  'subscription_required', 'share_not_found', 'share_link_expired', 'share_invite_limit_reached', 'share_taken_down',
  'reminder_not_found', 'reminder_limit_reached', 'attachment_not_found', 'attachment_upload_failed',
  'notebook_not_found', 'validation_payload_too_large', 'rate_limit_exceeded', 'parent_approval_needed',
  'server_internal_error', 'server_database_error', 'server_unavailable',
  'not_awaiting_parent', 'code_invalid', 'already_redeemed', 'invalid_request', 'not_old_enough',
  'terms_outdated', 'rate_limited', 'parent_email_invalid', 'not_approved', 'guardian_held', 'approval_too_old',
] as const;
