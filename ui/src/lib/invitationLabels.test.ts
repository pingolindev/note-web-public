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

import { describe, it, expect } from 'vitest';
import { invitationNote, noAccountAction } from './invitationLabels';

describe('somebody with no account, in the Share panel', () => {
  it('says they were invited, and offers nothing while the invitation runs', () => {
    const live = { invite_expires_at: '2026-11-19T00:00:00Z', invite_expired: false };
    expect(invitationNote(live)).toBe('Invitation sent');
    expect(noAccountAction(live)).toBeNull();
  });

  it('offers to invite again once it ran out', () => {
    const late = { invite_expires_at: '2026-11-01T00:00:00Z', invite_expired: true };
    expect(invitationNote(late)).toBe('Invitation expired');
    expect(noAccountAction(late)).toBe('Invite again');
  });

  it('offers the e-mail a share from before invitations never had', () => {
    for (const old of [{ invite_expires_at: null, invite_expired: false }, {}]) {
      expect(invitationNote(old)).toBeNull();
      expect(noAccountAction(old)).toBe('Send invitation');
    }
  });
});
