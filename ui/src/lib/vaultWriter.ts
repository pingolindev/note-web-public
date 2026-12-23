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
 * Note vault key v2, the writer: new content-key wraps, and items sealed with the vault key itself
 * (the notebook list), go under v2 when writers are on for this page (lib/pqWriters) and every Note
 * session of the account reads v2: `/auth/me` `pq_reads.note` has bit 2. A reading older than ten
 * minutes counts as no until a fresh one arrives, and so does none at all; crypto.ts also keeps v1
 * while the page holds no v2. Every reader tries v2 right after v1, so this changes what is
 * written, never what can be read.
 */
import { pqSealWritersEnabled } from './pqWriters';
import { setVaultV2WriteGate } from './crypto';

/** Readiness bit: the session reads Note vault key v2. */
export const READS_VAULT_V2 = 2;
const FRESH_MS = 10 * 60 * 1000;

let reading: { note: number; at: number } | null = null;
let refresher: (() => Promise<void>) | null = null;
let refreshing: Promise<void> | null = null;

/** Take the account's Note readiness from the data of an /auth/me answer (none when it states none). */
export function noteReadsFrom(data: unknown): void {
  const note = (data as { pq_reads?: { note?: unknown } } | null | undefined)?.pq_reads?.note;
  reading = typeof note === 'number' && Number.isInteger(note) && note >= 0 ? { note, at: Date.now() } : null;
}

/** How to read /auth/me again when the reading has aged (the auth store's). */
export function setNoteReadsRefresher(refresh: () => Promise<void>): void {
  refresher = refresh;
}

/** Forget the reading (a sign-out, a wipe, another account). */
export function forgetNoteReads(): void {
  reading = null;
}

/** Whether new vault writes go under v2 now. */
export function vaultV2Writes(): boolean {
  if (!pqSealWritersEnabled() || !reading) return false;
  if (Date.now() - reading.at > FRESH_MS) {
    if (refresher && !refreshing) {
      refreshing = refresher().catch(() => {}).finally(() => { refreshing = null; });
    }
    return false;
  }
  return (reading.note & READS_VAULT_V2) !== 0;
}

setVaultV2WriteGate(vaultV2Writes);
