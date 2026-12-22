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
 * Telling someone in the note that a card was given to them: the server's
 * `POST /api/v1/items/{id}/card-notices` queues a push with no words of the
 * board in it. The person is named as the note's
 * owner, or by the share they are in the note by: never by an address.
 * Best effort: a card is given whether or not anyone is told.
 *
 * Where the server has it off (BOARD_CARD_NOTICES), it answers
 * 404, and this page asks no more until it loads again.
 */

import { apiRequest } from '../apiClient';
import { OWNER_PERSON } from './model';
import { shareOfPerson } from './people';

let off = false;

/** What the request names for the person `personId` is, or null when nobody can be named. */
export function noticeBody(personId: string): { to_owner: true } | { to_share: string } | null {
  if (personId === OWNER_PERSON) return { to_owner: true };
  const share = shareOfPerson(personId);
  return share ? { to_share: share } : null;
}

export async function tellAssignee(noteId: string, personId: string): Promise<void> {
  const body = noticeBody(personId);
  if (off || !body) return;
  const r = await apiRequest<unknown>(`/api/v1/items/${noteId}/card-notices`, { method: 'POST', body });
  if (!r.success && (r as { status?: number }).status === 404) off = true;
}

/** Tests only. */
export function resetCardNoticesForTests(): void {
  off = false;
}
