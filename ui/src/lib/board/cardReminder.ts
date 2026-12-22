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
 * A reminder for a card's due date, through the note's reminders (paid, the
 * note's owner only: the server keeps reminders for the note's owner). It is
 * one of the board note's reminders, set beside its own one (the bell's).
 *
 * The server sees when it fires (it has to) and that it has details. The
 * details are sealed under a key made from the note's content key for this
 * use only, and name the card: a device that opens them knows which card the
 * reminder is for. The card names the reminder too (its `reminder`), which is
 * how the board finds it again when the due date moves.
 */

import { blake3 } from '@noble/hashes/blake3';
import { dueMoment } from './cardFace';

/** A card due on a day, with no time: reminded at this hour of that day. */
export const REMIND_HOUR = 9;

/** When a card due at `due` reminds: a day alone at REMIND_HOUR there, here; a time at that time. */
export function remindAt(due: string | null): Date | null {
  if (!due) return null;
  const at = dueMoment(due);
  if (!at) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(due)) at.setHours(REMIND_HOUR, 0, 0, 0);
  return at;
}

/** The key a card reminder's details are sealed with: from the note's content key, for nothing else. */
export function detailsKey(contentKey: Uint8Array): Uint8Array {
  return blake3(contentKey, { context: 'pingolin-note board card reminder details v1' });
}

/** What a card reminder's details hold. */
export function detailsFor(cardId: string): string {
  return JSON.stringify({ kind: 'board-card', card: cardId });
}

/** The card a reminder's opened details name, or null. */
export function cardOfDetails(plaintext: string | null): string | null {
  if (!plaintext) return null;
  try {
    const d = JSON.parse(plaintext) as { kind?: unknown; card?: unknown };
    return d.kind === 'board-card' && typeof d.card === 'string' ? d.card : null;
  } catch {
    return null;
  }
}

/** Whether a reminder set for `was` must be set again for the card's due date now. */
export function remindAgain(triggerAt: string, due: string | null, now: Date): 'keep' | 'move' | 'drop' {
  const at = remindAt(due);
  if (!at) return 'drop';
  if (Math.abs(Date.parse(triggerAt) - at.getTime()) < 60_000) return 'keep';
  // A date moved into the past reminds no one; the old reminder goes.
  return at.getTime() > now.getTime() ? 'move' : 'drop';
}
