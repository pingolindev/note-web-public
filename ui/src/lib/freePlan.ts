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
 * The free plan's sharing and reminders, as the Share panel and the
 * reminder bell say them: up to 3 notes (boards are notes) shared
 * at a time, each with up to 2 people, and up to 10 reminders
 * waiting to fire. Notebooks, and no limits, are Premium.
 *
 * The server decides
 * and serves the numbers and its counts on GET /api/v1/quota. This only says
 * them: one short line while there is room, and the limit's line with the
 * upgrade button once there is none. A server from before the numbers serves
 * none of them, and nothing is said.
 */

import { apiRequest } from './apiClient';

/** The part of GET /api/v1/quota this reads. Every field may be missing. */
export interface PlanNumbers {
  max_shared_items?: number;
  shared_items?: number | null;
  max_share_recipients?: number;
  max_active_reminders?: number;
  active_reminders?: number | null;
}

/** What the Share panel says about the plan. */
export type ShareLine =
  /** The note is not shared yet: how many notes are, of how many. */
  | { kind: 'notes'; used: number; max: number }
  /** The note is shared: how many people it is shared with, of how many. */
  | { kind: 'people'; used: number; max: number }
  /** Every shared note's place is taken: this one can't be shared. */
  | { kind: 'notesFull'; max: number }
  /** The note has as many people as a note can have. */
  | { kind: 'peopleFull'; max: number }
  /** A notebook: sharing one is Premium. */
  | { kind: 'notebook' };

/** What the reminder bell says about the plan. */
export type ReminderLine =
  | { kind: 'count'; used: number; max: number }
  | { kind: 'full'; max: number };

const limited = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0;
const counted = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0;

/**
 * The people a note is shared with as the free plan counts them: every row
 * but an invitation that ran out, and but the note's notebook's (the
 * notebook's sharing is its owner's, `via_notebook`). A row the recipient
 * turned away counts: its sender is never told.
 */
export function countedPeople(rows: readonly { invite_expired?: boolean; via_notebook?: boolean }[]): number {
  return rows.filter(r => !r.invite_expired && !r.via_notebook).length;
}

/**
 * The Share panel's line for a note shared with `people` (countedPeople), or
 * a notebook. Null: nothing to say (Premium, or a server that says no numbers).
 */
export function shareLine(numbers: PlanNumbers | null, target: { notebook: boolean; people: number }): ShareLine | null {
  if (!numbers) return null;
  const { max_shared_items: maxNotes, max_share_recipients: maxPeople, shared_items: used } = numbers;
  if (!limited(maxNotes) && !limited(maxPeople)) return null;
  if (target.notebook) return { kind: 'notebook' };
  if (target.people > 0) {
    if (!limited(maxPeople)) return null;
    return target.people >= maxPeople
      ? { kind: 'peopleFull', max: maxPeople }
      : { kind: 'people', used: target.people, max: maxPeople };
  }
  if (!limited(maxNotes) || !counted(used)) return null;
  return used >= maxNotes ? { kind: 'notesFull', max: maxNotes } : { kind: 'notes', used, max: maxNotes };
}

/**
 * The bell's line. `moving`: the note has a reminder this one takes the
 * place of, which never counts as one more, so the bell is never full for it.
 */
export function reminderLine(numbers: PlanNumbers | null, opts: { moving: boolean }): ReminderLine | null {
  if (!numbers) return null;
  const { max_active_reminders: max, active_reminders: used } = numbers;
  if (!limited(max) || !counted(used)) return null;
  if (used >= max && !opts.moving) return { kind: 'full', max };
  return { kind: 'count', used, max };
}

/**
 * A 402 a share came back with, as the line to show with the upgrade button:
 * the limit it names (its `quota.limit` says the number), or null for any other
 * refusal (`premium_required_sharing` and the like: the plain upgrade prompt).
 */
export function shareRefusal(code: string | undefined, quota?: { limit?: number } | null): ShareLine | null {
  const max = limited(quota?.limit) ? quota!.limit! : null;
  switch (code) {
    case 'quota_shared_items_exceeded': return max === null ? null : { kind: 'notesFull', max };
    case 'quota_share_recipients_exceeded': return max === null ? null : { kind: 'peopleFull', max };
    case 'premium_required_notebook_sharing': return { kind: 'notebook' };
    default: return null;
  }
}

/** A 402 a reminder came back with, as the bell's full line; null for any other. */
export function reminderRefusal(code: string | undefined, quota?: { limit?: number } | null): ReminderLine | null {
  if (code !== 'quota_active_reminders_exceeded' || !limited(quota?.limit)) return null;
  return { kind: 'full', max: quota!.limit! };
}

/** Whether a line leaves no room: the panel shows it with the upgrade button in place of the invite field. */
export function isFull(line: ShareLine | ReminderLine | null): boolean {
  return !!line && (line.kind === 'notesFull' || line.kind === 'peopleFull' || line.kind === 'notebook' || line.kind === 'full');
}

/** The plan's numbers and counts now (GET /api/v1/quota); null when they could not be read. */
export async function readPlanNumbers(): Promise<PlanNumbers | null> {
  const r = await apiRequest<PlanNumbers>('/api/v1/quota');
  return r.success && r.data ? r.data : null;
}
