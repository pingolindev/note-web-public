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
 * The anchor for Note's share seals: per account and item (a note or a notebook), the lowest
 * content-key generation at which this browser saw a share seal whose ML-DSA half verified under
 * the sender's pinned ML-DSA key. From it on, a seal of that item without its half is refused as
 * one whose signature fails (lib/keyOps: a seal alone opens nothing, one beside a classical box is
 * set aside and the box stands); below it, the Ed25519 half decides, as before. It only goes down
 * and comes from nothing but a verified half. Kept trust, like the pins and the rollback floors
 * (lib/account KEPT_TRUST_STORES): a sign-out keeps it, an erasure removes it. Before the account
 * is confirmed nothing is required or kept.
 */
import { scopedGetItem, scopedSetItem } from './account';

export const PAIRS_FROM_STORE = 'pingolin_note_pairs_from';

function anchors(): Record<string, number> {
  try {
    const parsed = JSON.parse(scopedGetItem(PAIRS_FROM_STORE) ?? '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/** Whether a seal of `itemId` at `generation` needs its ML-DSA half on this browser. */
export function halfRequired(itemId: string, generation: number): boolean {
  const from = anchors()[itemId.toLowerCase()];
  return Number.isInteger(from) && from >= 0 && generation >>> 0 >= from;
}

/** A seal of `itemId` at `generation` came with a half that verified: the anchor comes down to it. */
export function noteVerifiedHalf(itemId: string, generation: number): void {
  const all = anchors();
  const id = itemId.toLowerCase();
  const at = generation >>> 0;
  const from = all[id];
  if (Number.isInteger(from) && from <= at) return;
  all[id] = at;
  try {
    scopedSetItem(PAIRS_FROM_STORE, JSON.stringify(all));
  } catch {
    // Storage full: the rule holds as far as it is stored.
  }
}
