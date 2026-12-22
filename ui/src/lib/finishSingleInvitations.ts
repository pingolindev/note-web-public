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
 * A note shared on its own with an address that had no account, finished once
 * the address has one.
 *
 * ## What is waiting
 *
 * Sharing a note with an address nobody has an account for can seal nothing:
 * there is no key to seal to. The server keeps the share as an invitation,
 * with no key; e-mails the address an invitation to make an account with it
 * (the server's `invite_mail`); and hands the row to the account that signs up
 * with that address, at that account's first read of its inbox (the row is
 * then claimed, and the owner's devices are woken to sync). The key can only
 * come from the owner: this page, in a browser or in either app.
 *
 * ## The rule
 *
 * - The server lists the caller's shares an invitation left without a key
 *   (`GET /api/v1/shares/unfinished`). Only claimed ones are finished: the
 *   address has an account, and the account has asked for its shares.
 * - Only one made in the note's own Share panel (`single`): a notebook's share
 *   writes a row per note, and so does nothing else here tell them apart from
 *   rows a removal from the notebook has not reached yet.
 * - A note in a notebook whose standing list has the address belongs to the
 *   notebook's invitation, finished by its own rule: the notebook first, then
 *   its notes. Finished here by itself, it would hand over a note with no
 *   invitation to answer.
 * - The directory is asked for the account's keys. No answer is not "no
 *   account": nothing is concluded, and it is asked again.
 * - The keys are trusted as any share's are (`shareNoteWithRecipientResult`):
 *   first contact pins them; a key that differs from the one pinned here is
 *   not sealed to, and the owner approves it in the Share panel.
 * - It finishes, it does not share: the server writes only the keyless row
 *   that is there. A share the owner removed while this was on its way stays
 *   removed.
 * - Each row is tried at most once per FINISH_RETRY_MS, and at most
 *   FINISH_PER_PASS rows are sealed in one pass: the server takes a set
 *   number of shares a minute from an owner.
 */

import { FINISH_RETRY_MS } from './finishInvitations';
import type { DirectoryKeys } from './recipientKeys';

/** One share of the caller's that an invitation left without a key
 *  (`GET /api/v1/shares/unfinished`, the server's `UnfinishedShare`). */
export interface UnfinishedShare {
  share_id: string;
  item_id: string;
  item_type: number;
  notebook_id: string | null;
  recipient_email: string;
  permission: string;
  /** Made in the note's own Share panel (the server's `invite_single`). Absent
   *  from a server that does not say: then it is not finished here. */
  single?: boolean;
  /** An account has signed up with the address and asked for its shares. */
  claimed: boolean;
  invite_expires_at: string | null;
  /** Ran out before anybody claimed it. */
  expired: boolean;
  created_at: string;
}

/** What finishing one share came to. */
/** 'taken-down': a copyright takedown holds the note (stores/takedowns); the server finishes nothing for it. */
export type SingleFinishOutcome = 'done' | 'not-here' | 'key-changed' | 'cannot-sign' | 'upgrade' | 'taken-down' | 'failed';

export interface SingleFinishSteps {
  /** The server's list; null when it could not be read. */
  unfinished: () => Promise<readonly UnfinishedShare[] | null>;
  /** Whether the notebook's standing list has this address, waiting or finished. */
  inStanding: (notebookId: string, email: string) => boolean;
  /** The notebook this page has the note in, if it has the note and it is in one. */
  localNotebookOf: (itemId: string) => string | null;
  /** The directory's keys for these addresses; null when it could not be asked. */
  lookup: (emails: string[]) => Promise<ReadonlyMap<string, DirectoryKeys> | null>;
  /** Seal the note for `keys` and send it as a finish. */
  finish: (share: UnfinishedShare, keys: DirectoryKeys) => Promise<SingleFinishOutcome>;
  now: () => number;
}

/** When each share was last tried here, by share id: one page's memory. */
export type SingleTried = Map<string, number>;

/** How many shares one pass seals at most. */
export const FINISH_PER_PASS = 10;

const NOTE = 1;

/** The shares this pass may finish, oldest try first. */
export function dueToFinish(
  rows: readonly UnfinishedShare[],
  steps: Pick<SingleFinishSteps, 'inStanding' | 'localNotebookOf'>,
  tried: SingleTried,
  now: number,
): UnfinishedShare[] {
  return rows
    .filter((r) => r.claimed && !r.expired && r.item_type === NOTE)
    // Only a share made on its own. A notebook's share wrote a row per note,
    // and a removal from the notebook deletes them one at a time: rows left by
    // a removal that stopped halfway look like this too, and must not be
    // finished by another of the owner's devices.
    .filter((r) => r.single === true)
    // Nor one in a notebook whose standing list has the address, by the
    // server's word or this page's: that invitation is the notebook's.
    .filter((r) => ![r.notebook_id, steps.localNotebookOf(r.item_id)]
      .some((nb) => !!nb && steps.inStanding(nb, r.recipient_email)))
    .filter((r) => {
      const last = tried.get(r.share_id);
      return last === undefined || now - last >= FINISH_RETRY_MS;
    })
    .slice(0, FINISH_PER_PASS);
}

/**
 * Finish the caller's single-note shares whose people have an account now.
 *
 * @returns the share ids that were finished.
 */
export async function finishSingleInvitations(steps: SingleFinishSteps, tried: SingleTried): Promise<string[]> {
  let rows: readonly UnfinishedShare[] | null;
  try {
    rows = await steps.unfinished();
  } catch {
    rows = null;
  }
  if (!rows) return [];
  const due = dueToFinish(rows, steps, tried, steps.now());
  if (due.length === 0) return [];
  let directory: ReadonlyMap<string, DirectoryKeys> | null;
  try {
    directory = await steps.lookup([...new Set(due.map((r) => r.recipient_email.toLowerCase()))]);
  } catch {
    directory = null;
  }
  // No answer is not "no account": nothing is concluded, and it is asked again.
  if (!directory) return [];
  const finished: string[] = [];
  for (const row of due) {
    tried.set(row.share_id, steps.now());
    const keys = directory.get(row.recipient_email.toLowerCase());
    if (!keys) continue;
    let outcome: SingleFinishOutcome;
    try {
      outcome = await steps.finish(row, keys);
    } catch {
      outcome = 'failed';
    }
    if (outcome === 'done') {
      finished.push(row.share_id);
      tried.delete(row.share_id);
    } else if (outcome === 'upgrade') {
      // The owner's plan no longer includes sharing: every other one would be
      // refused the same way.
      break;
    }
  }
  return finished;
}
