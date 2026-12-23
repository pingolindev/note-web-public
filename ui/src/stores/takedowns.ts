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

import { createSignal } from 'solid-js';
import { apiRequest } from '../lib/apiClient';
import { authStore } from './auth';

/**
 * The signed-in account's own notes and notebooks a copyright takedown holds
 * (GET /api/v1/shares/taken-down). Such an item can't be shared, or filed into
 * a shared notebook, until the takedown is lifted; the server refuses either
 * way, and this lets the page say so before anything is tried (the Share
 * panel, the move into a notebook).
 *
 * Read with every sync, and again after a share is refused for it. Kept in
 * memory only, for the account it was read for: another account signing in
 * reads none of it.
 */
interface Held {
  account: string | null;
  items: ReadonlySet<string>;
}

const [held, setHeld] = createSignal<Held>({ account: null, items: new Set() });

/** One item of the server's list. */
interface TakenDownItem {
  item_id?: unknown;
}

/** The ids in the server's answer: anything else in it is ignored. */
export function heldIds(rows: unknown): Set<string> | null {
  if (!Array.isArray(rows)) return null;
  const ids = new Set<string>();
  for (const row of rows as TakenDownItem[]) {
    if (typeof row?.item_id === 'string' && row.item_id) ids.add(row.item_id);
  }
  return ids;
}

export const takedownsStore = {
  /** Whether a takedown holds `itemId`, one of this account's own items. */
  isHeld(itemId: string | null | undefined): boolean {
    if (!itemId) return false;
    const now = held();
    return now.account !== null && now.account === (authStore.user()?.id ?? null) && now.items.has(itemId);
  },

  /** Read the list again. A failed read keeps what was known. Never throws. */
  async load(): Promise<void> {
    const account = authStore.user()?.id ?? null;
    if (!account) return;
    try {
      const r = await apiRequest<unknown>('/api/v1/shares/taken-down');
      const ids = r.success ? heldIds(r.data) : null;
      if (ids && (authStore.user()?.id ?? null) === account) setHeld({ account, items: ids });
    } catch {
      // Kept as it was; the server refuses a share of a held item whatever this says.
    }
  },

  /** Tests only. */
  setForTests(account: string | null, items: string[]): void {
    setHeld({ account, items: new Set(items) });
  },
};
