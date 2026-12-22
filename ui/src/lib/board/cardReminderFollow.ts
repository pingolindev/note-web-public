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
 * The owner's device keeps each card's reminder on its due date
 * (lib/board/cardReminder): moved with the date, gone with it, forgotten when
 * the reminder went elsewhere, and deleted when no card names it any more.
 *
 * Forgetting and deleting are only done on what is known to be
 * current: the page's list of reminders is read once
 * when the page loads, and a board can come from this browser's cache, so
 * either can be hours behind the server. So:
 *   - the page's list only says whether anything looks out of step; the
 *     server's list is read again before anything is forgotten or deleted;
 *   - nothing is done until the notes have been brought up to date since the
 *     page loaded, so a card's link saved elsewhere is in the board;
 *   - a reminder no card names is deleted only once it is older than
 *     ORPHAN_GRACE_MS: the device that made it writes its card's link after
 *     the server made it, and may not have saved that yet.
 * A link to another note's reminder (a board's conflict copy names the
 * original's) is forgotten, and that reminder is never touched.
 */
import type { Reminder } from '../../stores/reminders';
import { remindAgain } from './cardReminder';

/** How long a reminder no card names is left alone: its card's link may still be on its way. */
export const ORPHAN_GRACE_MS = 10 * 60_000;

/** A card as the follow reads it. */
export interface CardLink {
  id: string;
  due: string | null;
  reminder: string | null;
}

export interface ReminderPlan {
  /** This note's card reminders no card names, old enough: deleted. */
  remove: string[];
  /** Cards whose reminder is gone, or is another note's: the link goes, nothing is deleted. */
  unlink: string[];
  /** Cards whose due date moved: a reminder at the new time, the old one deleted. */
  move: string[];
  /** Cards whose due date went or passed: the reminder deleted, the link gone. */
  drop: { card: string; reminder: string }[];
}

/** A reminder this note's board may change or delete: a card's, of this note. */
export function isThisNotesCardReminder(noteId: string, r: Reminder | undefined): r is Reminder {
  return !!r && r.itemId === noteId && r.forCard === true;
}

export function planCardReminders(noteId: string, cards: CardLink[], reminders: Reminder[], now: Date): ReminderPlan {
  const plan: ReminderPlan = { remove: [], unlink: [], move: [], drop: [] };
  const named = new Set(cards.map(c => c.reminder).filter((id): id is string => !!id));
  for (const r of reminders) {
    if (!isThisNotesCardReminder(noteId, r) || r.fired || named.has(r.id)) continue;
    const made = Date.parse(r.createdAt);
    if (Number.isFinite(made) && now.getTime() - made >= ORPHAN_GRACE_MS) plan.remove.push(r.id);
  }
  for (const card of cards) {
    if (!card.reminder) continue;
    const r = reminders.find(x => x.id === card.reminder);
    if (!isThisNotesCardReminder(noteId, r)) { plan.unlink.push(card.id); continue; }
    const step = remindAgain(r.triggerAt, card.due, now);
    if (step === 'move') plan.move.push(card.id);
    else if (step === 'drop' && !r.fired) plan.drop.push({ card: card.id, reminder: r.id });
  }
  return plan;
}

function nothingIn(plan: ReminderPlan): boolean {
  return plan.remove.length === 0 && plan.unlink.length === 0 && plan.move.length === 0 && plan.drop.length === 0;
}

export interface FollowDeps {
  /** The board's cards as they are now. */
  cards(): CardLink[];
  /** The page's list of reminders: only whether anything looks out of step. */
  known(): Reminder[];
  /** The server's list now, or null when it could not be read. */
  fresh(): Promise<Reminder[] | null>;
  /** The notes have been brought up to date since the page loaded. */
  boardIsCurrent(): boolean;
  remove(reminderId: string): Promise<unknown>;
  unlink(cardId: string): void;
  move(cardId: string): Promise<unknown>;
  now(): Date;
}

export async function followCardReminders(
  noteId: string,
  d: FollowDeps,
): Promise<'nothing' | 'waiting' | 'unreachable' | 'done'> {
  if (nothingIn(planCardReminders(noteId, d.cards(), d.known(), d.now()))) return 'nothing';
  if (!d.boardIsCurrent()) return 'waiting';
  const list = await d.fresh();
  if (!list) return 'unreachable';
  // The board again too: it may have changed while the list was read.
  const plan = planCardReminders(noteId, d.cards(), list, d.now());
  for (const id of plan.remove) await d.remove(id);
  for (const cardId of plan.unlink) d.unlink(cardId);
  for (const cardId of plan.move) await d.move(cardId);
  for (const { card, reminder } of plan.drop) {
    await d.remove(reminder);
    d.unlink(card);
  }
  return 'done';
}
