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
 * Two edits of one note, put together.
 *
 * An edit is refused (409) when the server has a newer version than the one
 * it was made on: another device or person saved first, or the edit waited
 * in the offline queue while the note changed elsewhere. Both are measured
 * against the version the edit was made on (the base), and put together:
 *
 *  - each field from whichever side changed it: the title, colour, notebook,
 *    editor mode, pin and archive;
 *  - labels added and removed as each side did;
 *  - a checklist's items by id (lib/checklistMerge);
 *  - a text note's words line by line (`mergeText`);
 *  - a position, a cover or the attachments mark, which follow other
 *    changes, the server's when both moved.
 *
 * Null on a real clash: both changed the title, the colour, the notebook or
 * the same lines of the text, to different things; or one checklist item, as
 * lib/checklistMerge says. The caller then keeps both, as before (a conflict
 * copy). A board is not put together here: its own path merges its state.
 * Fields another app wrote (`extras`) are not this app's to change: the
 * server's go.
 */
import type { NoteItem } from '../stores/notes';
import { markdownToItems, itemsToMarkdown, type ChecklistItem } from './checklistItems';
import { either, mergeChecklistItems, mergeLabels } from './checklistMerge';

/**
 * Lines changed on one side, past which two texts are not compared: the edit
 * is kept as a copy instead. Keeps a merge of two very different long texts
 * from taking seconds and tens of megabytes.
 */
const MAX_LINE_EDITS = 1500;

/** For each line of `a`, the line of `b` it is (a longest common subsequence, Myers' way), or -1; null when they differ in more than MAX_LINE_EDITS lines. */
export function matchLines(a: readonly number[], b: readonly number[]): Int32Array | null {
  const out = new Int32Array(a.length).fill(-1);
  // The same at the start and at the end: matched as they are.
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) { out[head] = head; head++; }
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) {
    out[a.length - 1 - tail] = b.length - 1 - tail;
    tail++;
  }
  const n = a.length - head - tail;
  const m = b.length - head - tail;
  if (n === 0 || m === 0) return out;
  const max = n + m;
  const offset = max + 1;
  const v = new Int32Array(2 * max + 3);
  // trace[d]: v as step d found it, for diagonals -d-1 .. d+1.
  const trace: Int32Array[] = [];
  let steps = -1;
  for (let d = 0; d <= max && steps < 0; d++) {
    if (d > MAX_LINE_EDITS) return null;
    trace.push(v.slice(offset - d - 1, offset + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1]) ? v[offset + k + 1] : v[offset + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[head + x] === b[head + y]) { x++; y++; }
      v[offset + k] = x;
      if (x >= n && y >= m) { steps = d; break; }
    }
  }
  // Back from the end: each step's diagonal run is a run of matched lines.
  let x = n;
  let y = m;
  for (let d = steps; d > 0; d--) {
    const at = (k: number) => trace[d][k + d + 1];
    const k = x - y;
    const down = k === -d || (k !== d && at(k - 1) < at(k + 1));
    const prevK = down ? k + 1 : k - 1;
    const prevX = at(prevK);
    const startX = down ? prevX : prevX + 1;
    const startY = startX - k;
    while (x > startX && y > startY) { x--; y--; out[head + x] = head + y; }
    x = prevX;
    y = prevX - prevK;
  }
  while (x > 0 && y > 0) { x--; y--; out[head + x] = head + y; }
  return out;
}

const sameLines = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((l, i) => l === b[i]);

/** One side's change: the base's lines [from, to) became `lines` (an empty range: lines put in before `from`). */
interface Hunk { from: number; to: number; lines: string[] }

/** One side's changes, from its lines matched to the base's (`matchLines`). */
function hunksOf(matches: Int32Array, baseLength: number, side: string[]): Hunk[] {
  const out: Hunk[] = [];
  let bi = 0;
  let si = 0;
  for (let i = 0; i <= baseLength; i++) {
    const end = i === baseLength;
    if (!end && matches[i] < 0) continue;
    const sj = end ? side.length : matches[i];
    if (i > bi || sj > si) out.push({ from: bi, to: i, lines: side.slice(si, sj) });
    bi = i + 1;
    si = sj + 1;
  }
  return out;
}

const sameHunk = (a: Hunk, b: Hunk) => a.from === b.from && a.to === b.to && sameLines(a.lines, b.lines);

/** Do two changes touch the same lines: a line both changed, or lines one put in inside a stretch the other changed? */
function clash(a: Hunk, b: Hunk): boolean {
  if (Math.max(a.from, b.from) < Math.min(a.to, b.to)) return true;
  const inside = (put: Hunk, range: Hunk) => put.from === put.to && range.from < put.from && put.from < range.to;
  return inside(a, b) || inside(b, a);
}

/**
 * Two edits of a text put together line by line (a three-way merge): each
 * side's changes are measured against the base, and both are made, wherever
 * they do not touch the same lines. Lines both put in at the same place go in
 * the server's first; a change both made the same way, once. Null when both
 * changed the same lines, or the texts are too far apart to compare.
 */
export function mergeText(base: string, local: string, server: string): string | null {
  if (local === server || server === base) return local;
  if (local === base) return server;
  const ids = new Map<string, number>();
  const idsOf = (lines: string[]) => lines.map(line => {
    let id = ids.get(line);
    if (id === undefined) { id = ids.size; ids.set(line, id); }
    return id;
  });
  const B = base.split('\n');
  const L = local.split('\n');
  const S = server.split('\n');
  const b = idsOf(B);
  const toLocal = matchLines(b, idsOf(L));
  const toServer = matchLines(b, idsOf(S));
  if (!toLocal || !toServer) return null;
  const theirs = hunksOf(toServer, B.length, S);
  const ours = hunksOf(toLocal, B.length, L).filter(o => !theirs.some(t => sameHunk(t, o)));
  for (const o of ours) if (theirs.some(t => clash(t, o))) return null;
  // In base order; at one place, lines put in before a stretch changed there, and the server's first.
  const all = [...theirs.map(h => ({ h, side: 0 })), ...ours.map(h => ({ h, side: 1 }))]
    .sort((x, y) => x.h.from - y.h.from || (x.h.to - x.h.from) - (y.h.to - y.h.from) || x.side - y.side);
  const out: string[] = [];
  let at = 0;
  for (const { h } of all) {
    out.push(...B.slice(at, h.from), ...h.lines);
    at = Math.max(at, h.to);
  }
  out.push(...B.slice(at));
  return out.join('\n');
}

const sameValue = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** The server's when both changed it: a position, or what follows the note's files. */
function followServer<T>(base: T, local: T, server: T): T {
  return either(base, local, server, sameValue)?.value ?? server;
}

const itemsOf = (n: Partial<NoteItem>): ChecklistItem[] =>
  n.checklistItems?.length ? n.checklistItems : markdownToItems(n.body ?? '');

const isBoard = (n: Partial<NoteItem>) => n.noteType === 'board' || n.boardState !== undefined;

/**
 * An edit (`local`, on `base`) put together with the server's newer version;
 * null on a real clash, or for a board. Only the fields `local` carries are
 * put together and returned: what an edit does not carry is the server's
 * (lib/noteDocument writes it from the row).
 */
export function mergeNotes(base: Partial<NoteItem>, local: Partial<NoteItem>, server: Partial<NoteItem>): Partial<NoteItem> | null {
  if (isBoard(base) || isBoard(local) || isBoard(server)) return null;
  const has = (field: keyof NoteItem) => local[field] !== undefined;
  const out: Partial<NoteItem> = {};
  // A note made another kind on one side (a text into a list) is not put together.
  const kind = base.noteType ?? 'text';
  if ((local.noteType ?? kind) !== kind || (server.noteType ?? 'text') !== kind) return null;
  if (has('noteType')) out.noteType = kind;

  if (has('body') || has('checklistItems')) {
    if (kind === 'checklist') {
      const items = mergeChecklistItems(itemsOf(base), itemsOf(local), itemsOf(server));
      if (!items) return null;
      out.checklistItems = items;
      out.body = itemsToMarkdown(items);
    } else {
      const body = mergeText(base.body ?? '', local.body ?? '', server.body ?? '');
      if (body === null) return null;
      out.body = body;
    }
  }
  for (const field of ['title', 'color', 'notebookId', 'editMode'] as const) {
    if (!has(field)) continue;
    const value = either(base[field] ?? null, local[field] ?? null, server[field] ?? null, sameValue);
    if (!value) return null;
    (out as Record<string, unknown>)[field] = value.value;
  }
  for (const field of ['isPinned', 'isArchived'] as const) {
    if (has(field)) out[field] = either(!!base[field], !!local[field], !!server[field])!.value;
  }
  if (has('labels')) out.labels = mergeLabels(base.labels ?? [], local.labels ?? [], server.labels ?? []);
  if (has('sortOrder')) out.sortOrder = followServer(base.sortOrder ?? 0, local.sortOrder ?? 0, server.sortOrder ?? 0);
  if (has('hasAttachments')) out.hasAttachments = followServer(!!base.hasAttachments, !!local.hasAttachments, !!server.hasAttachments);
  if (has('cover')) out.cover = followServer(base.cover ?? null, local.cover ?? null, server.cover ?? null);
  return out;
}
