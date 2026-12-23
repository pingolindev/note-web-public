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
 * Two edits of one checklist, put together.
 *
 * A checklist has no live session (lib/collab binds text notes only), so each
 * note window saves the whole list. When the server refuses a save because
 * someone saved first (409), the window's list and theirs are both compared
 * with the version the window's list came from (its base), and put together:
 *
 *  - An item is followed by its id. An item an older app wrote has none: it
 *    is matched by its words and tick, then by its words alone. Two items that
 *    both have ids are never matched by their words.
 *  - Its text and its tick each come from whichever side changed them.
 *  - An item either side added stays. An item one side removed goes, unless
 *    the other side changed it.
 *  - The order is the server's, with this window's added and moved items put
 *    back after the item they followed here.
 *  - The title, colour and notebook come from whichever side changed them;
 *    the labels are added and removed as each side did.
 *
 * Null when the two really clash: both changed one item's text, or the title,
 * the colour or the notebook, to different things, or one side removed an
 * item the other changed. The caller then keeps both (a conflict copy).
 * Nothing either side did is dropped without one.
 */
import { newItemId, withItemIds, type ChecklistItem } from './checklistItems';

/** What a checklist window saves, as far as a merge goes. */
export interface ChecklistVersion {
  title: string;
  items: readonly ChecklistItem[];
  labels: readonly string[];
  color: string | null;
  notebookId: string | null;
}

const sameItem = (a: ChecklistItem, b: ChecklistItem) => a.text === b.text && a.checked === b.checked;

/**
 * For each item of `other`, the index of the `base` item it is, or -1.
 * By id; then, for an item without an id on either side, by words and tick,
 * then by words.
 */
function matchTo(base: readonly ChecklistItem[], other: readonly ChecklistItem[]): number[] {
  const taken = new Array<boolean>(base.length).fill(false);
  const out = new Array<number>(other.length).fill(-1);
  const byId = new Map<string, number>();
  base.forEach((item, i) => { if (item.id && !byId.has(item.id)) byId.set(item.id, i); });
  other.forEach((item, j) => {
    const i = item.id ? byId.get(item.id) : undefined;
    if (i !== undefined && !taken[i]) { taken[i] = true; out[j] = i; }
  });
  const byWords = (same: (a: ChecklistItem, b: ChecklistItem) => boolean) => other.forEach((item, j) => {
    if (out[j] >= 0) return;
    for (let i = 0; i < base.length; i++) {
      if (taken[i] || (base[i].id && item.id) || !same(base[i], item)) continue;
      taken[i] = true;
      out[j] = i;
      return;
    }
  });
  byWords(sameItem);
  byWords((a, b) => a.text === b.text);
  return out;
}

/**
 * `a` and `b` list the same entries in two orders: the most of them that are
 * in the same order in both (a longest increasing run of their places in `a`,
 * taken along `b`). The rest are the ones that moved.
 */
function keptInOrder(a: readonly number[], b: readonly number[]): Set<number> {
  const place = new Map(a.map((e, i) => [e, i]));
  const seq = b.map(e => place.get(e)!);
  // tails[n]: where in `seq` the smallest end of a run of n + 1 is.
  const tails: number[] = [];
  const prev = new Array<number>(seq.length).fill(-1);
  seq.forEach((p, k) => {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (seq[tails[mid]] < p) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prev[k] = tails[lo - 1];
    tails[lo] = k;
  });
  const kept = new Set<number>();
  for (let k = tails.length ? tails[tails.length - 1] : -1; k >= 0; k = prev[k]) kept.add(b[k]);
  return kept;
}

/** One value both sides may have changed: whichever changed it, or null when both did, differently. */
export function either<T>(base: T, local: T, server: T, same: (a: T, b: T) => boolean = Object.is): { value: T } | null {
  if (same(local, server) || same(local, base)) return { value: server };
  if (same(server, base)) return { value: local };
  return null;
}

/** Labels: the server's, less what this side took off, with what this side put on. */
export function mergeLabels(base: readonly string[], local: readonly string[], server: readonly string[]): string[] {
  const removed = new Set(base.filter(l => !local.includes(l)));
  const out = server.filter(l => !removed.has(l));
  for (const l of local) if (!base.includes(l) && !out.includes(l)) out.push(l);
  return out;
}

/**
 * The items of three versions of a list, put together; null on a clash (see
 * the top of this file). `local` is this window's list, `server` the one it
 * was refused against, `base` the one both came from.
 */
export function mergeChecklistItems(
  base: readonly ChecklistItem[],
  local: readonly ChecklistItem[],
  server: readonly ChecklistItem[],
): ChecklistItem[] | null {
  // One entry per item, whichever versions hold it. Entries 0..base.length-1
  // are the base's items; additions follow.
  type Entry = { b?: ChecklistItem; l?: ChecklistItem; s?: ChecklistItem };
  const entries: Entry[] = base.map(b => ({ b }));
  const localEntry = matchTo(base, local).map((i, j) => {
    if (i >= 0) { entries[i].l = local[j]; return i; }
    entries.push({ l: local[j] });
    return entries.length - 1;
  });
  // An item both sides added (the same id, on neither side in the base): one entry.
  const addedHere = new Map<string, number>();
  localEntry.forEach((e, j) => { const id = local[j].id; if (!entries[e].b && id) addedHere.set(id, e); });
  const serverEntry = matchTo(base, server).map((i, j) => {
    if (i >= 0) { entries[i].s = server[j]; return i; }
    const id = server[j].id;
    const same = id ? addedHere.get(id) : undefined;
    if (same !== undefined && !entries[same].s) { entries[same].s = server[j]; return same; }
    entries.push({ s: server[j] });
    return entries.length - 1;
  });

  // What each entry becomes, or null when it is gone.
  const result: (ChecklistItem | null)[] = [];
  for (const { b, l, s } of entries) {
    if (b && l && s) {
      const text = either(b.text, l.text, s.text);
      const checked = either(b.checked, l.checked, s.checked);
      if (!text || !checked) return null;
      result.push({ ...s, id: s.id ?? b.id ?? l.id, text: text.value, checked: checked.value });
    } else if (b && (l || s)) {
      // Removed on one side: gone, unless the other side changed it.
      if (!sameItem(b, (l ?? s)!)) return null;
      result.push(null);
    } else if (b) {
      result.push(null);
    } else if (l && s) {
      // Added on both sides under one id: the same words, or a clash.
      if (!sameItem(l, s)) return null;
      result.push({ ...s });
    } else {
      result.push({ ...(l ?? s)! });
    }
  }

  // The server's order, then this side's additions and moves put back.
  const order = serverEntry.filter(e => result[e] !== null);
  const inBase = (e: number) => e < base.length;
  const common = (side: number[]) => side.filter(e => inBase(e));
  const baseOrder = base.map((_, i) => i);
  const unmovedHere = keptInOrder(baseOrder.filter(i => entries[i].l), common(localEntry));
  const unmovedThere = keptInOrder(baseOrder.filter(i => entries[i].s), common(serverEntry));
  const toPlace = new Set(localEntry.filter(e => result[e] !== null
    && (!inBase(e) ? !entries[e].s : !unmovedHere.has(e) && unmovedThere.has(e))));
  const placed = order.filter(e => !toPlace.has(e));
  /** Added on the server only: saved before ours, so it stays ahead of what we add in the same place. */
  const theirsOnly = (e: number) => !inBase(e) && !entries[e].l;
  localEntry.forEach((e, j) => {
    if (!toPlace.has(e)) return;
    // After the nearest item before it here that is in the list already.
    let at = 0;
    for (let k = j - 1; k >= 0; k--) {
      const before = placed.indexOf(localEntry[k]);
      if (before >= 0) { at = before + 1; break; }
    }
    while (at < placed.length && theirsOnly(placed[at])) at++;
    placed.splice(at, 0, e);
  });

  return withItemIds(placed.map(e => {
    const item = result[e]!;
    return item.id ? item : { ...item, id: newItemId() };
  }));
}

/**
 * A whole checklist window's save put together with the version it was
 * refused against; null on a clash. `local` is what the window sent, `base`
 * the version its list came from, `server` the version the server has.
 */
export function mergeChecklist(base: ChecklistVersion, local: ChecklistVersion, server: ChecklistVersion): ChecklistVersion | null {
  const items = mergeChecklistItems(base.items, local.items, server.items);
  const title = either(base.title, local.title, server.title);
  const color = either(base.color ?? null, local.color ?? null, server.color ?? null);
  const notebookId = either(base.notebookId ?? null, local.notebookId ?? null, server.notebookId ?? null);
  if (!items || !title || !color || !notebookId) return null;
  return {
    title: title.value,
    items,
    labels: mergeLabels(base.labels, local.labels, server.labels),
    color: color.value,
    notebookId: notebookId.value,
  };
}
