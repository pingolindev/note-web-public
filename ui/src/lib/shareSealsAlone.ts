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
 * Retiring the classical copies for Note's shares: a note or notebook this account owns whose key still
 * reaches someone in a box (a share row with `has_box`, the classical copy a quantum computer opens)
 * gets a fresh content key once every holder of it reads seals alone (Note readiness bit 16). The
 * ordinary rotation (lib/shareUtils `rotateContentKey`, `rotateNotebookContentKey`: nobody removed, a
 * note's attachments follow) seals the new key to each of them alone, so no box of the key in use is
 * left. A fresh key and not the boxes dropped: a box taken before would otherwise open every later edit.
 *
 * Only where this page writes seals alone, two minutes after the page loaded, one item at a time, a
 * few seconds apart, at most `maxPerLoad` items looked at a load, each looked at no more than once a
 * day, and in one tab of the browser at a time. Skipped: the trash, notes with edits not yet synced,
 * notes this account does not own or does not share, and whatever failed earlier in this load (a
 * later load looks again). Each of this account's own notebooks is looked at: they are few, and the
 * list does not say which are shared.
 */
import { apiRequest } from './apiClient';
import { askTwice } from './askTwice';
import { expectedAccount } from './crypto';
import { pqSealAloneWritersEnabled, READS_SHARE_SEAL_ALONE } from './pqWriters';
import { rotateContentKey, rotateNotebookContentKey } from './shareUtils';
import { notesStore } from '../stores/notes';
import { notebooksStore } from '../stores/notebooks';
import { errorLine } from './errorLine';

/** An item the pass looks at. */
export interface SealsAloneTarget {
  kind: 'note' | 'notebook';
  id: string;
}

export interface ShareSealsAloneOptions {
  startDelayMs?: number;
  gapMs?: number;
  maxPerLoad?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

/** How long a note looked at is left alone. */
export const SHARE_SEALS_ALONE_EVERY_MS = 24 * 60 * 60 * 1000;

const checkedKey = (account: string) => `pingolin.note.share_seals_alone.checked.${account}`;

function readChecked(account: string): Record<string, number> {
  try {
    const parsed = JSON.parse(globalThis.localStorage?.getItem(checkedKey(account)) ?? '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeChecked(account: string, checked: Record<string, number>): void {
  // Only items still here are kept, so the record does not grow with items long gone.
  const here = new Set([...notesStore.notes().map((n) => n?.id), ...notebooksStore.notebooks().map((nb) => nb.id)]);
  const kept = Object.fromEntries(Object.entries(checked).filter(([id]) => here.has(id)));
  try {
    globalThis.localStorage?.setItem(checkedKey(account), JSON.stringify(kept));
  } catch {
    // The day's limit then holds for this load only.
  }
}

/**
 * This account's own shared notes, then its own notebooks, not looked at for a day, minus `skip`, in
 * the stores' order.
 */
export function shareSealsAloneCandidates(
  checked: Readonly<Record<string, number>>,
  now: number,
  skip: ReadonlySet<string> = new Set(),
): SealsAloneTarget[] {
  const due = (id: string) => !skip.has(id) && now - (checked[id] ?? 0) >= SHARE_SEALS_ALONE_EVERY_MS;
  const notes = notesStore
    .notes()
    .filter((n) => n && n.isShared && !n.deleted && !n.foreignOwner && n.openedVia !== 'share' && !n.pendingSync)
    .filter((n) => due(n.id))
    .map((n): SealsAloneTarget => ({ kind: 'note', id: n.id }));
  const notebooks = notebooksStore
    .notebooks()
    .filter((nb) => nb && !!notebooksStore.notebookVersion(nb.id) && due(nb.id))
    .map((nb): SealsAloneTarget => ({ kind: 'notebook', id: nb.id }));
  return [...notes, ...notebooks];
}

/**
 * Whether the item `noteId` (a note or a notebook) still gives its key in a box to someone while every
 * one of its holders reads seals alone; null when the server's answers did not come.
 */
export async function needsSealsAloneRekey(noteId: string): Promise<boolean | null> {
  const shares = await askTwice(() =>
    apiRequest<{ recipient_email?: unknown; has_wrap?: boolean; has_box?: boolean }[]>(`/api/v1/items/${noteId}/shares`),
  );
  if (!shares.success || !Array.isArray(shares.data)) return null;
  const holders = shares.data.filter(
    (s): s is { recipient_email: string; has_wrap?: boolean; has_box?: boolean } =>
      !!s && typeof s.recipient_email === 'string' && s.has_wrap !== false,
  );
  if (!holders.some((s) => s.has_box === true)) return false;
  const lookup = await askTwice(() =>
    apiRequest<{ users: { email: string; pq_reads?: number | null }[] }>('/api/v1/users/public-keys', {
      method: 'POST',
      body: { emails: holders.map((s) => s.recipient_email) },
    }),
  );
  if (!lookup.success || !Array.isArray(lookup.data?.users)) return null;
  const reads = new Map(lookup.data.users.map((u) => [u.email.toLowerCase(), u.pq_reads ?? 0]));
  return holders.every((s) => ((reads.get(s.recipient_email.toLowerCase()) ?? 0) & READS_SHARE_SEAL_ALONE) !== 0);
}

let running = false;

/** One pass; resolves with what it did. */
export async function runShareSealsAlone(
  opts: ShareSealsAloneOptions = {},
): Promise<{ rotated: number; failed: number; looked: number }> {
  const {
    startDelayMs = 120_000,
    gapMs = 3_000,
    maxPerLoad = 20,
    sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
    now = () => Date.now(),
  } = opts;
  const none = { rotated: 0, failed: 0, looked: 0 };
  if (running) return none;
  running = true;
  const pass = async () => {
    await sleep(startDelayMs);
    const account = expectedAccount()?.id ?? null;
    if (!account || !pqSealAloneWritersEnabled()) return none;
    const checked = readChecked(account);
    const tried = new Set<string>();
    let rotated = 0;
    let failed = 0;
    let looked = 0;
    while (looked < maxPerLoad) {
      if ((expectedAccount()?.id ?? null) !== account || !pqSealAloneWritersEnabled()) break;
      const next = shareSealsAloneCandidates(checked, now(), tried)[0];
      if (!next) break;
      tried.add(next.id);
      looked++;
      const needs = await needsSealsAloneRekey(next.id).catch(() => null);
      let done = needs === false;
      if (needs) {
        try {
          done = (next.kind === 'note' ? await rotateContentKey(next.id) : await rotateNotebookContentKey(next.id)).rotated;
        } catch (e) {
          console.warn(`[note] shares as seals alone: a ${next.kind} was not re-keyed this time`, errorLine(e));
        }
        if (done) rotated++;
      }
      if (done) {
        checked[next.id] = now();
        writeChecked(account, checked);
      } else {
        failed++;
      }
      await sleep(gapMs);
    }
    return { rotated, failed, looked };
  };
  try {
    const locks = (globalThis as { navigator?: { locks?: LockManager } }).navigator?.locks;
    if (locks?.request) {
      return await locks.request('pingolin-note-share-seals-alone', { ifAvailable: true }, (lock) => (lock ? pass() : none));
    }
    return await pass();
  } finally {
    running = false;
  }
}
