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
 * The people a board's cards can be given to: the note's owner, and each
 * person in the note who has opened the board.
 *
 * Each person adds themselves, by their share, when they open the board (model
 * joinBoard), and the owner's device adds itself and numbers them (model
 * setPeople). No one's device lists people from the owner's share list: the
 * sharer gets the same answer whether someone declined, blocked them, is
 * waiting for a parent's approval, or has not acted yet (Note's rule,
 * share_by_email), so that list cannot say who is in the note, and nothing
 * here may tell. Someone who never opens the board (whyever) is never listed;
 * one who leaves by themselves looks to everyone else as if they stayed; one
 * the owner takes off is no longer current. End-to-end encrypted with the rest
 * of the board, by ids that say nothing of anyone: the owner is OWNER_PERSON,
 * everyone else their share. Never an address.
 */

import { blake3 } from '@noble/hashes/blake3';
import { OWNER_PERSON, type Person } from './model';

const SHARE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PREFIX = 's_';

/** The person a share is, in a board: the share's id, never the address it was made to. Null for no share id. */
export function sharePerson(shareId: string): string | null {
  const id = shareId.trim().toLowerCase();
  return SHARE.test(id) ? PREFIX + id : null;
}

/** The share a person is (for telling them a card was given to them), or null for the owner or anything else. */
export function shareOfPerson(personId: string): string | null {
  if (!personId.startsWith(PREFIX)) return null;
  const id = personId.slice(PREFIX.length);
  return SHARE.test(id) ? id : null;
}

const HEX = '0123456789abcdef';

/** How older boards keyed a person: their address, lower-cased, made into an id. Kept to rename them. */
export function legacyPersonId(email: string): string {
  const h = blake3(new TextEncoder().encode(`pingolin-note-board-person:${email.trim().toLowerCase()}`));
  let id = 'p';
  for (let i = 0; i < 10; i++) id += HEX[h[i] >> 4] + HEX[h[i] & 15];
  return id;
}

/** A share of the note as the server lists it to the owner (`GET /api/v1/items/{id}/shares`). */
export interface ShareRow {
  id: string;
  recipient_email?: string | null;
}

/**
 * The owner's shares as the board's people know them: every share the owner
 * has, whatever its recipient did (model setPeople takes away "current" from
 * someone whose share is gone, and adds no one); and how an older board's ids
 * become these (its addresses are only read here, never written).
 */
export function noteRoster(
  ownerEmail: string | null | undefined,
  rows: readonly ShareRow[],
): { shares: string[]; renames: Map<string, string> } {
  const shares: string[] = [];
  const renames = new Map<string, string>();
  if (ownerEmail) renames.set(legacyPersonId(ownerEmail), OWNER_PERSON);
  for (const row of rows) {
    const person = sharePerson(row.id);
    if (!person) continue;
    if (!shares.includes(person)) shares.push(person);
    if (row.recipient_email) renames.set(legacyPersonId(row.recipient_email), person);
  }
  return { shares, renames };
}

/** What a person is shown as: their name, else the owner as the owner, else their number in the note. */
export function personLabel(
  person: Person,
  words: { owner: string; someone: string; numbered: (n: number) => string },
): string {
  const name = person.name.trim();
  if (name) return name;
  if (person.owner) return words.owner;
  return person.n ? words.numbered(person.n) : words.someone;
}
