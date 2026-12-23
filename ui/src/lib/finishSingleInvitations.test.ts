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
import { FINISH_RETRY_MS } from './finishInvitations';
import {
  dueToFinish, finishSingleInvitations, FINISH_PER_PASS,
  type SingleFinishOutcome, type SingleFinishSteps, type SingleTried, type UnfinishedShare,
} from './finishSingleInvitations';
import type { DirectoryKeys } from './recipientKeys';

const KEYS: DirectoryKeys = { userId: 'zoe-id', sharingPub: 'cc'.repeat(32), signingPub: 'dd'.repeat(32) };

let n = 0;
function row(over: Partial<UnfinishedShare> = {}): UnfinishedShare {
  n += 1;
  return {
    share_id: `s${n}`, item_id: `note-${n}`, item_type: 1, notebook_id: null,
    recipient_email: 'Zoe@Example.test', permission: 'view', single: true, claimed: true,
    invite_expires_at: '2026-11-20T00:00:00Z', expired: false, created_at: '2026-11-12T00:00:00Z',
    ...over,
  };
}

function harness(rows: UnfinishedShare[] | null, opts: {
  directory?: Record<string, DirectoryKeys> | null;
  outcome?: (r: UnfinishedShare) => SingleFinishOutcome;
  standing?: Record<string, string[]>;
  /** The notebook this page has each note in. */
  local?: Record<string, string>;
} = {}) {
  let clock = 5_000_000;
  const finished: string[] = [];
  const asked: string[][] = [];
  const directory = opts.directory === undefined ? { 'zoe@example.test': KEYS } : opts.directory;
  const steps: SingleFinishSteps = {
    unfinished: async () => rows,
    inStanding: (nb, email) => (opts.standing?.[nb] ?? []).includes(email.toLowerCase()),
    localNotebookOf: (id) => opts.local?.[id] ?? null,
    lookup: async (emails) => {
      asked.push(emails);
      return directory ? new Map(Object.entries(directory)) : null;
    },
    finish: async (r) => {
      const o = opts.outcome ? opts.outcome(r) : 'done';
      finished.push(r.share_id);
      return o;
    },
    now: () => clock,
  };
  return { steps, finished, asked, tick: (ms: number) => { clock += ms; } };
}

describe('finishing a note shared before its reader had an account', () => {
  it('finishes the claimed ones, and only notes not covered by a notebook invitation', async () => {
    const claimed = row();
    const waiting = row({ claimed: false });
    const ranOut = row({ expired: true });
    const notebook = row({ item_type: 2 });
    const inBook = row({ notebook_id: 'nb-1' });
    const inOtherBook = row({ notebook_id: 'nb-2' });
    const h = harness([claimed, waiting, ranOut, notebook, inBook, inOtherBook], { standing: { 'nb-1': ['zoe@example.test'] } });
    const done = await finishSingleInvitations(h.steps, new Map());
    expect(done).toEqual([claimed.share_id, inOtherBook.share_id]);
    expect(h.finished).toEqual([claimed.share_id, inOtherBook.share_id]);
    expect(h.asked).toEqual([['zoe@example.test']]);
  });

  /**
   * Removing someone from a notebook takes them off its standing list first
   * and deletes their note rows one at a time. Rows a removal has not reached
   * yet look just like a notebook's waiting rows, and another of the owner's
   * devices must not finish them.
   */
  it('finishes only a share made on its own, never a notebook\'s row', async () => {
    const own = row();
    const notebooks = row({ single: false, notebook_id: 'nb-gone' });
    const unsaid = row({ single: undefined });
    const h = harness([own, notebooks, unsaid]);
    expect(await finishSingleInvitations(h.steps, new Map())).toEqual([own.share_id]);
    expect(h.finished).toEqual([own.share_id]);
  });

  it('leaves a note whose notebook HERE has the address on its standing list, whatever the server row says', async () => {
    const inLocalBook = row({ notebook_id: null });
    const h = harness([inLocalBook], { local: { [inLocalBook.item_id]: 'nb-9' }, standing: { 'nb-9': ['zoe@example.test'] } });
    expect(await finishSingleInvitations(h.steps, new Map())).toEqual([]);
  });

  it('concludes nothing from no answer', async () => {
    const tried: SingleTried = new Map();
    const noList = harness(null);
    expect(await finishSingleInvitations(noList.steps, tried)).toEqual([]);
    expect(noList.asked).toEqual([]);

    const noDirectory = harness([row()], { directory: null });
    expect(await finishSingleInvitations(noDirectory.steps, tried)).toEqual([]);
    expect(noDirectory.finished).toEqual([]);
    expect(tried.size).toBe(0);
  });

  it('tries each at most once per retry interval, and forgets one that went', async () => {
    const failing = row();
    const going = row();
    const tried: SingleTried = new Map();
    const h = harness([failing, going], { outcome: (r) => (r === failing ? 'failed' : 'done') });
    expect(await finishSingleInvitations(h.steps, tried)).toEqual([going.share_id]);
    expect(tried.has(failing.share_id)).toBe(true);
    expect(tried.has(going.share_id)).toBe(false);

    h.finished.length = 0;
    h.tick(FINISH_RETRY_MS - 1);
    await finishSingleInvitations(h.steps, tried);
    expect(h.finished).toEqual([going.share_id]);

    h.finished.length = 0;
    h.tick(1);
    await finishSingleInvitations(h.steps, tried);
    expect(h.finished).toEqual([failing.share_id, going.share_id]);
  });

  it('leaves an address the directory has no account for, and tries it again later', async () => {
    const tried: SingleTried = new Map();
    const r = row({ recipient_email: 'nobody@example.test' });
    const h = harness([r]);
    expect(await finishSingleInvitations(h.steps, tried)).toEqual([]);
    expect(h.finished).toEqual([]);
    expect(tried.has(r.share_id)).toBe(true);
  });

  it('stops at a plan that no longer shares', async () => {
    const rows = [row(), row(), row()];
    const h = harness(rows, { outcome: () => 'upgrade' });
    await finishSingleInvitations(h.steps, new Map());
    expect(h.finished).toEqual([rows[0].share_id]);
  });

  it('seals a bounded number in one pass', async () => {
    const rows = Array.from({ length: FINISH_PER_PASS + 3 }, () => row());
    expect(dueToFinish(rows, { inStanding: () => false, localNotebookOf: () => null }, new Map(), 0)).toHaveLength(FINISH_PER_PASS);
    const h = harness(rows);
    expect(await finishSingleInvitations(h.steps, new Map())).toHaveLength(FINISH_PER_PASS);
  });
});
