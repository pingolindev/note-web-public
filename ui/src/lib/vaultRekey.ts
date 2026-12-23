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
 * Note vault key v2, the re-key pass: this account's own notes and notebooks whose key is still
 * wrapped under vault key v1 get a fresh content key, wrapped under v2, through the ordinary
 * rotation (lib/shareUtils: everyone who has the item keeps it, nobody is removed, attachments
 * follow). A fresh key and not the same key wrapped again: the server replaces an owner wrap only
 * in a rotation, and a copy of the v1 wrap taken before would otherwise open every later edit too.
 *
 * Only while new vault writes go under v2 (lib/vaultWriter), a minute after the page loaded, one
 * item at a time, a few seconds apart, at most `maxPerLoad` a load, and in one tab of the browser
 * at a time. Skipped: the trash, notes with edits not yet synced, items this account does not own,
 * and whatever failed earlier in this load (a later load tries it again). It stops at a sign-out or
 * when the account stops being ready. The notebook list, sealed straight under the vault key, is
 * written again whole first. Not moved yet: notes that never had a content key.
 */
import { expectedAccount, sealedVaultVersion, vaultWrapVersion } from './crypto';
import { vaultV2Writes } from './vaultWriter';
import { rotateContentKey, rotateNotebookContentKey } from './shareUtils';
import { notesStore } from '../stores/notes';
import { notebooksStore } from '../stores/notebooks';
import { errorLine } from './errorLine';

export interface RekeyTarget {
  kind: 'note' | 'notebook';
  id: string;
}

export interface RekeyOptions {
  startDelayMs?: number;
  gapMs?: number;
  maxPerLoad?: number;
  sleep?: (ms: number) => Promise<void>;
}

/** This account's notes and notebooks whose key is wrapped under vault key v1, minus `skip`. */
export function rekeyTargets(skip: ReadonlySet<string> = new Set()): RekeyTarget[] {
  const out: RekeyTarget[] = [];
  for (const n of notesStore.notes()) {
    if (!n || n.deleted || n.foreignOwner || n.openedVia === 'share' || n.pendingSync || skip.has(n.id)) continue;
    if (!n.wrappedContentKey || !n.wrappedContentKeyNonce) continue;
    if (vaultWrapVersion(n.wrappedContentKey, n.wrappedContentKeyNonce) === 'v1') out.push({ kind: 'note', id: n.id });
  }
  for (const nb of notebooksStore.notebooks()) {
    if (skip.has(nb.id) || !notebooksStore.notebookVersion(nb.id)) continue;
    const wrap = notebooksStore.notebookWrap(nb.id);
    if (wrap && vaultWrapVersion(wrap.key, wrap.nonce) === 'v1') out.push({ kind: 'notebook', id: nb.id });
  }
  return out;
}

let running = false;

/** One pass of the re-key; resolves with what it did. */
export async function runVaultRekey(opts: RekeyOptions = {}): Promise<{ rotated: number; failed: number }> {
  const {
    startDelayMs = 60_000,
    gapMs = 3_000,
    maxPerLoad = 60,
    sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  } = opts;
  const none = { rotated: 0, failed: 0 };
  if (running) return none;
  running = true;
  const pass = async (): Promise<{ rotated: number; failed: number }> => {
    await sleep(startDelayMs);
    const account = expectedAccount()?.id ?? null;
    const tried = new Set<string>();
    let rotated = 0;
    let failed = 0;
    // The notebook list first: one write, the list as held, sealed under v2 by encryptNote.
    const list = notebooksStore.listSealedOnServer();
    if (account && expectedAccount()?.id === account && vaultV2Writes() && list && sealedVaultVersion(list) === 'v1') {
      let ok = false;
      try {
        ok = await notebooksStore.rewriteListWhole();
      } catch (e) {
        console.warn('[note] vault v2 re-key: the notebook list was not moved this time', errorLine(e));
      }
      if (ok) rotated++;
      else failed++;
      await sleep(gapMs);
    }
    while (rotated + failed < maxPerLoad) {
      if (!account || (expectedAccount()?.id ?? null) !== account || !vaultV2Writes()) break;
      const next = rekeyTargets(tried)[0];
      if (!next) break;
      tried.add(next.id);
      let ok = false;
      try {
        const r = next.kind === 'note' ? await rotateContentKey(next.id) : await rotateNotebookContentKey(next.id);
        ok = r.rotated;
      } catch (e) {
        console.warn('[note] vault v2 re-key: an item was not moved this time', errorLine(e));
      }
      if (ok) rotated++;
      else failed++;
      await sleep(gapMs);
    }
    return { rotated, failed };
  };
  try {
    const locks = (globalThis as { navigator?: { locks?: LockManager } }).navigator?.locks;
    if (locks?.request) {
      return await locks.request('pingolin-note-vault-rekey', { ifAvailable: true }, (lock) => (lock ? pass() : none));
    }
    return await pass();
  } finally {
    running = false;
  }
}
