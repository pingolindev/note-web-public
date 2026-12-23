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
 * Reminders store: manages note reminders via the server-scheduled endpoints.
 *
 * The server sees trigger_at (unencrypted) so it can schedule push notifications.
 * Reminder details (if any) are encrypted like note content.
 *
 * This store also schedules in-browser Notification firings via setTimeout
 * while the tab is open, for snappy local reminders without waiting for push.
 */
import { createSignal, createMemo } from 'solid-js';
import { apiRequest } from '../lib/apiClient';

export interface Reminder {
  id: string;
  itemId: string;
  triggerAt: string;
  repeatRule: string | null;
  fired: boolean;
  dismissed: boolean;
  createdAt: string;
  updatedAt: string;
  /**
   * Set by one of a board's cards for its due date (lib/board/cardReminder):
   * its sealed details name the card. Not the note's own reminder, which the
   * note's bell shows and changes (`byNoteId` leaves these out).
   */
  forCard?: boolean;
}

/** Why a create was refused: the status, the server's words, and for a 402 its code and counts. */
export interface ReminderRefusal {
  error: string;
  status?: number;
  error_code?: string;
  quota?: { limit?: number; current?: number };
}

interface ServerReminder {
  id: string;
  item_id: string;
  user_id: string;
  trigger_at: string;
  repeat_rule: string | null;
  encrypted_details: string | null;
  details_nonce: string | null;
  fired: boolean;
  dismissed: boolean;
  created_at: string;
  updated_at: string;
}

const [reminders, setReminders] = createSignal<Reminder[]>([]);
const [loaded, setLoaded] = createSignal(false);

const pendingTimeouts = new Map<string, ReturnType<typeof setTimeout>>();

/** Per note, the next-upcoming active reminder (else the latest that fired). */
function nextPerNote(list: Reminder[]): Map<string, Reminder> {
  const map = new Map<string, Reminder>();
  const now = Date.now();
  // Sort by trigger_at ascending so upcoming ones win; fall back to latest fired.
  const sorted = [...list].sort((a, b) => a.triggerAt.localeCompare(b.triggerAt));
  for (const r of sorted) {
    if (r.dismissed) continue;
    const existing = map.get(r.itemId);
    const isUpcoming = new Date(r.triggerAt).getTime() >= now;
    if (!existing || (isUpcoming && !existing.dismissed)) {
      map.set(r.itemId, r);
    }
  }
  return map;
}

function fromServer(s: ServerReminder): Reminder {
  return {
    id: s.id,
    itemId: s.item_id,
    triggerAt: s.trigger_at,
    repeatRule: s.repeat_rule,
    fired: s.fired,
    dismissed: s.dismissed,
    createdAt: s.created_at,
    updatedAt: s.updated_at,
    ...(s.encrypted_details ? { forCard: true } : {}),
  };
}

function clearTimer(reminderId: string) {
  const t = pendingTimeouts.get(reminderId);
  if (t !== undefined) {
    clearTimeout(t);
    pendingTimeouts.delete(reminderId);
  }
}

function scheduleLocal(r: Reminder, onFire: (r: Reminder) => void) {
  clearTimer(r.id);
  if (r.fired || r.dismissed) return;
  const delay = new Date(r.triggerAt).getTime() - Date.now();
  // setTimeout caps at ~24.8 days; only schedule within that window
  if (delay < 0 || delay > 2_000_000_000) return;
  const t = setTimeout(() => {
    pendingTimeouts.delete(r.id);
    onFire(r);
  }, delay);
  pendingTimeouts.set(r.id, t);
}

/** A reminder gone on the server: no longer listed here, nor set to fire. */
function forget(reminderId: string) {
  clearTimer(reminderId);
  setReminders(prev => prev.filter(r => r.id !== reminderId));
}

/**
 * After a create that named `replaces`: the server's `replaced` says whether
 * it deleted that one. Absent, the server predates it and kept it: deleted
 * here, as the bell always did (a note's own, so no `?card=1`).
 */
async function settleReplaced(replaces: string, replaced: boolean | undefined) {
  if (replaced === true) { forget(replaces); return; }
  if (replaced === undefined) {
    const gone = await apiRequest(`/api/v1/reminders/${replaces}`, { method: 'DELETE' });
    if (gone.success) forget(replaces);
  }
}

export const remindersStore = {
  reminders,
  loaded,

  /** The note's own reminder indexed by noteId (the next-upcoming active one): what its bell shows and changes. */
  byNoteId: createMemo(() => nextPerNote(reminders().filter(r => !r.forCard))),

  /** Any reminder of a note, a board's cards' among them, indexed by noteId: its card's chip, the Reminders view. */
  nextByNoteId: createMemo(() => nextPerNote(reminders())),

  /** Upcoming reminders (not fired, not dismissed), sorted by trigger time. */
  upcoming: createMemo(() =>
    reminders()
      .filter(r => !r.dismissed && !r.fired)
      .sort((a, b) => a.triggerAt.localeCompare(b.triggerAt))
  ),

  /**
   * Every reminder on the server, read and not adopted: nothing here changes
   * and nothing is set to fire. For "Save my notes" on the waiting screen
   * (lib/saveMyNotes.ts). A free account has none (402); null when the server
   * couldn't be read.
   */
  async readAll(): Promise<Reminder[] | null> {
    const result = await apiRequest<ServerReminder[]>('/api/v1/reminders');
    if (!result.success) return result.status === 402 ? [] : null;
    return (result.data || []).map(fromServer);
  },

  async sync(onFire: (r: Reminder) => void) {
    const result = await apiRequest<ServerReminder[]>('/api/v1/reminders');
    if (!result.success) {
      // 402 (premium-only) is expected for free-tier users: treat as empty
      if (result.status === 402) {
        setReminders([]);
        setLoaded(true);
      }
      return;
    }
    const list = (result.data || []).map(fromServer);
    setReminders(list);
    setLoaded(true);

    // Schedule in-tab firing for anything due in the next ~24 days
    for (const r of list) scheduleLocal(r, onFire);
  },

  /**
   * Create the note's reminder. `replaces`: the note's reminder this one takes
   * the place of, deleted by the server in the same step, so moving a reminder
   * never counts as one more on the free plan and a refusal leaves the old one
   * set. A server from before `replaces` says nothing of it, and the old one is
   * deleted after, as the bell always did.
   */
  async create(
    itemId: string,
    triggerAt: Date,
    onFire: (r: Reminder) => void,
    opts: { replaces?: string } = {},
  ): Promise<Reminder | ReminderRefusal | null> {
    const result = await apiRequest<ServerReminder & { replaced?: boolean }>('/api/v1/reminders', {
      method: 'POST',
      body: {
        item_id: itemId,
        trigger_at: triggerAt.toISOString(),
        ...(opts.replaces ? { replaces: opts.replaces } : {}),
      },
    });
    if (!result.success) {
      return { error: result.error, status: result.status, error_code: result.error_code, quota: result.quota };
    }
    if (opts.replaces) await settleReplaced(opts.replaces, result.data.replaced);
    const r = fromServer(result.data);
    // Replace any existing reminder for this note in-memory (not a card's: those are the board's)
    setReminders(prev => [...prev.filter(x => x.itemId !== itemId || x.forCard), r]);
    scheduleLocal(r, onFire);
    return r;
  },

  /**
   * A reminder for one of a board's cards (lib/board/cardReminder): beside the
   * note's own, never in its place. `details` is sealed by the caller and
   * names the card.
   */
  async createForCard(
    itemId: string,
    triggerAt: Date,
    details: { ciphertext: string; nonce: string },
    onFire: (r: Reminder) => void,
    opts: { replaces?: string } = {},
  ): Promise<(Reminder & { replaced: boolean }) | ReminderRefusal> {
    const result = await apiRequest<ServerReminder & { replaced?: boolean }>('/api/v1/reminders', {
      method: 'POST',
      body: {
        item_id: itemId,
        trigger_at: triggerAt.toISOString(),
        encrypted_details: details.ciphertext,
        details_nonce: details.nonce,
        // The card's reminder this one moves: the server deletes it in the same
        // step, when it is this note's card's (a conflict copy's names the
        // original's, which stays).
        ...(opts.replaces ? { replaces: opts.replaces } : {}),
      },
    });
    if (!result.success) {
      return { error: result.error, status: result.status, error_code: result.error_code, quota: result.quota };
    }
    const replaced = result.data.replaced === true;
    if (replaced && opts.replaces) forget(opts.replaces);
    const r = { ...fromServer(result.data), forCard: true };
    setReminders(prev => [...prev, r]);
    scheduleLocal(r, onFire);
    return { ...r, replaced };
  },

  /**
   * The server's list as read just now (readAll), in place of the page's: a
   * board's card reminders are only forgotten or deleted on it
   * (lib/board/cardReminderFollow). A reminder new to the page fires here by
   * push, as one set on another device always has.
   */
  take(list: Reminder[]) {
    setReminders(list);
    setLoaded(true);
  },

  /**
   * Delete a reminder. `card` for a board card's (one with sealed details): the
   * server refuses to delete one without it, so a client that does not know
   * cards (an older page's bell, which counts a card's reminder as the
   * note's) cannot delete it by mistake.
   */
  async delete(reminderId: string, opts: { card?: boolean } = {}): Promise<boolean> {
    const result = await apiRequest(`/api/v1/reminders/${reminderId}${opts.card ? '?card=1' : ''}`, { method: 'DELETE' });
    if (!result.success) return false;
    clearTimer(reminderId);
    setReminders(prev => prev.filter(r => r.id !== reminderId));
    return true;
  },

  /** Delete any reminder attached to a note. Returns true if one was removed. */
  async deleteForNote(itemId: string): Promise<boolean> {
    const existing = reminders().find(r => r.itemId === itemId && !r.forCard);
    if (!existing) return false;
    return remindersStore.delete(existing.id);
  },

  /**
   * The note is gone for good (stores/notes `goneNotes`): its reminders went with it on the server,
   * and here neither their timers nor the list keep them.
   */
  forgetNote(itemId: string) {
    for (const r of reminders()) if (r.itemId === itemId) clearTimer(r.id);
    setReminders(prev => prev.some(r => r.itemId === itemId) ? prev.filter(r => r.itemId !== itemId) : prev);
  },

  /** Mark locally as fired (server-side field; best-effort UI update). */
  markFiredLocal(reminderId: string) {
    setReminders(prev => prev.map(r => r.id === reminderId ? { ...r, fired: true } : r));
    clearTimer(reminderId);
  },

  clearAllTimers() {
    for (const t of pendingTimeouts.values()) clearTimeout(t);
    pendingTimeouts.clear();
  },
};
