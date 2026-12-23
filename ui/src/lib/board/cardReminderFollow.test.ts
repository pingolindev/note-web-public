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

import { describe, expect, it } from 'vitest';
import type { Reminder } from '../../stores/reminders';
import {
  followCardReminders, isThisNotesCardReminder, ORPHAN_GRACE_MS, planCardReminders, type CardLink, type FollowDeps,
} from './cardReminderFollow';
import { remindAt } from './cardReminder';

const NOTE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_NOTE = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const NOW = new Date('2026-12-20T12:00:00Z');
const LONG_AGO = new Date(NOW.getTime() - 2 * ORPHAN_GRACE_MS).toISOString();
const JUST_NOW = new Date(NOW.getTime() - 60_000).toISOString();

function reminder(id: string, over: Partial<Reminder> = {}): Reminder {
  return {
    id, itemId: NOTE, triggerAt: remindAt('2026-12-24')!.toISOString(), repeatRule: null, fired: false, dismissed: false,
    createdAt: LONG_AGO, updatedAt: LONG_AGO, forCard: true, ...over,
  };
}
const card = (id: string, due: string | null, reminderId: string | null): CardLink => ({ id, due, reminder: reminderId });

describe('planCardReminders', () => {
  it('keeps a card\'s reminder on its due date', () => {
    const plan = planCardReminders(NOTE, [card('c1', '2026-12-24', 'r1')], [reminder('r1')], NOW);
    expect(plan).toEqual({ remove: [], unlink: [], move: [], drop: [] });
  });

  it('moves it with the date, and drops it with the date', () => {
    const plan = planCardReminders(NOTE, [card('c1', '2026-12-28', 'r1'), card('c2', null, 'r2')], [reminder('r1'), reminder('r2')], NOW);
    expect(plan.move).toEqual(['c1']);
    expect(plan.drop).toEqual([{ card: 'c2', reminder: 'r2' }]);
  });

  it('deletes a card reminder no card names, once it is old enough that no device is still writing its card\'s link', () => {
    const plan = planCardReminders(NOTE, [], [reminder('old'), reminder('new', { createdAt: JUST_NOW })], NOW);
    expect(plan.remove).toEqual(['old']);
  });

  it('never deletes the note\'s own reminder, a fired one, or another note\'s', () => {
    const plan = planCardReminders(NOTE, [], [
      reminder('own', { forCard: false }), reminder('fired', { fired: true }), reminder('elsewhere', { itemId: OTHER_NOTE }),
    ], NOW);
    expect(plan.remove).toEqual([]);
  });

  /** A board's conflict copy names the original's reminders. Forgotten, never touched. */
  it('forgets a link to a reminder that is gone or is another note\'s, and deletes nothing for it', () => {
    const plan = planCardReminders(NOTE, [card('c1', '2026-12-24', 'gone'), card('c2', '2026-12-30', 'theirs')],
      [reminder('theirs', { itemId: OTHER_NOTE })], NOW);
    expect(plan).toEqual({ remove: [], unlink: ['c1', 'c2'], move: [], drop: [] });
  });

  it('tells this note\'s card reminders from the rest', () => {
    expect(isThisNotesCardReminder(NOTE, reminder('r'))).toBe(true);
    expect(isThisNotesCardReminder(NOTE, reminder('r', { itemId: OTHER_NOTE }))).toBe(false);
    expect(isThisNotesCardReminder(NOTE, reminder('r', { forCard: false }))).toBe(false);
    expect(isThisNotesCardReminder(NOTE, undefined)).toBe(false);
  });
});

/** A board, the store's list of reminders, and the server's, with what was done to them. */
function rig(opts: { cards: CardLink[]; known: Reminder[]; fresh: Reminder[] | null; current?: boolean }) {
  const done: string[] = [];
  let asked = 0;
  const deps: FollowDeps = {
    cards: () => opts.cards,
    known: () => opts.known,
    fresh: async () => { asked++; return opts.fresh; },
    boardIsCurrent: () => opts.current ?? true,
    remove: async (id) => { done.push(`remove ${id}`); return true; },
    unlink: (cardId) => { done.push(`unlink ${cardId}`); },
    move: async (cardId) => { done.push(`move ${cardId}`); },
    now: () => NOW,
  };
  return { deps, done, asked: () => asked };
}

describe('followCardReminders', () => {
  it('asks the server nothing while nothing looks out of step', async () => {
    const r = rig({ cards: [card('c1', '2026-12-24', 'r1')], known: [reminder('r1')], fresh: [] });
    expect(await followCardReminders(NOTE, r.deps)).toBe('nothing');
    expect(r.asked()).toBe(0);
    expect(r.done).toEqual([]);
  });

  /**
   * Scenario A: a page open since the morning knows no reminder set on the
   * laptop since. Its card names one the page's list lacks: the server's list
   * is read again, and it is there. Nothing is forgotten or deleted.
   */
  it('reads the server\'s list again before it forgets or deletes anything, and believes that', async () => {
    const r = rig({ cards: [card('c1', '2026-12-24', 'set-on-laptop')], known: [], fresh: [reminder('set-on-laptop')] });
    expect(await followCardReminders(NOTE, r.deps)).toBe('done');
    expect(r.asked()).toBe(1);
    expect(r.done).toEqual([]);
  });

  it('does nothing when the server cannot be asked', async () => {
    const r = rig({ cards: [card('c1', '2026-12-24', 'r1')], known: [], fresh: null });
    expect(await followCardReminders(NOTE, r.deps)).toBe('unreachable');
    expect(r.done).toEqual([]);
  });

  /**
   * Scenario B: the board came from this browser's cache, older than the
   * reminders the server lists. Until the note has been brought up to date,
   * a reminder its card names on the server would look unnamed here.
   */
  it('waits for a board brought up to date before it acts', async () => {
    const r = rig({ cards: [], known: [reminder('linked-on-the-server')], fresh: [reminder('linked-on-the-server')], current: false });
    expect(await followCardReminders(NOTE, r.deps)).toBe('waiting');
    expect(r.asked()).toBe(0);
    expect(r.done).toEqual([]);
  });

  it('a reminder made a moment ago elsewhere, its link not saved yet, is left alone', async () => {
    const r = rig({ cards: [], known: [reminder('fresh', { createdAt: JUST_NOW })], fresh: [reminder('fresh', { createdAt: JUST_NOW })] });
    await followCardReminders(NOTE, r.deps);
    expect(r.done).toEqual([]);
  });

  it('acts on what the server says: an old orphan goes, a gone reminder is forgotten, a moved date moves', async () => {
    const r = rig({
      cards: [card('c1', '2026-12-24', 'deleted-elsewhere'), card('c2', '2026-12-28', 'r2')],
      known: [reminder('deleted-elsewhere'), reminder('r2'), reminder('orphan')],
      fresh: [reminder('r2'), reminder('orphan')],
    });
    expect(await followCardReminders(NOTE, r.deps)).toBe('done');
    expect(r.done).toEqual(['remove orphan', 'unlink c1', 'move c2']);
  });
});
