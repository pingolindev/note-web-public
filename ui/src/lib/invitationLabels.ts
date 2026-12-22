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
 * What the Share panel says of somebody a note was shared with who has no
 * account yet, and what it offers to do about it.
 *
 * Such a share is an invitation: the address is e-mailed, and the invitation runs
 * out after 7 days. An older share was never e-mailed; the panel offers to send the
 * e-mail now. One that ran out can be sent again. Both are a share written again with
 * nothing sealed, which renews it.
 */

import { t } from './i18n';

export interface InvitationState {
  /** When the invitation runs out; null or absent: made before invitations
   *  were e-mailed (or the server predates them). */
  invite_expires_at?: string | null;
  invite_expired?: boolean;
}

/** What is said of the invitation, under "Not signed up yet"; null for a
 *  share made before invitations were e-mailed (nothing was sent). */
export function invitationNote(share: InvitationState): string | null {
  if (share.invite_expired) return t('invites.expired');
  if (share.invite_expires_at) return t('invites.sent');
  return null;
}

/** The button's words, or null when there is nothing to do but wait. */
export function noAccountAction(share: InvitationState): string | null {
  if (share.invite_expired) return t('invites.inviteAgain');
  if (!share.invite_expires_at) return t('invites.send');
  return null;
}
