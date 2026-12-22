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
 * What a card shows on the board besides its title: its due date, how much
 * of its checklist is done, its labels and who it is given to. Pure, so the
 * rules are tested here and the board only draws them.
 */

/** A due date as a moment: a day alone ("2026-12-24") means that day, at its start, here. */
export function dueMoment(due: string): Date | null {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(due);
  if (day) return new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]));
  const t = Date.parse(due);
  return Number.isNaN(t) ? null : new Date(t);
}

/** The day a due date falls on, "YYYY-MM-DD" here, for a date field. */
export function dueDay(due: string | null): string {
  if (!due) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(due)) return due;
  const d = dueMoment(due);
  if (!d) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Past its day ('overdue'), on it or the next ('soon'), or later. A card
 * whose checklist is all ticked is never overdue: it is done.
 */
export function dueState(due: string, now: Date, done = false): 'overdue' | 'soon' | 'later' {
  const at = dueMoment(due);
  if (!at) return 'later';
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const day = new Date(at.getFullYear(), at.getMonth(), at.getDate());
  const days = Math.round((day.getTime() - today.getTime()) / 86_400_000);
  if (days < 0) return done ? 'later' : 'overdue';
  return days <= 1 ? 'soon' : 'later';
}

/** A due date as the card writes it: "24 Dec", with the year when it is not this one. */
export function formatDue(due: string, tag: string, now: Date): string {
  const at = dueMoment(due);
  if (!at) return due;
  const options: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' };
  if (at.getFullYear() !== now.getFullYear()) options.year = 'numeric';
  try {
    return at.toLocaleDateString(tag, options);
  } catch {
    return at.toLocaleDateString(undefined, options);
  }
}

/**
 * The people a card is given to, as one list in the page's language: "Ann, Bo, and Cy", "Ann, Bo und Cy",
 * "张三、李四和王五" (Intl.ListFormat). A browser without it, or a tag it refuses, gets the names with commas.
 */
export function listOfNames(names: readonly string[], tag: string): string {
  const ListFormat = (Intl as { ListFormat?: typeof Intl.ListFormat }).ListFormat;
  if (ListFormat) {
    for (const locale of [tag, undefined]) {
      try {
        return new ListFormat(locale, { type: 'conjunction' }).format(names);
      } catch {
        // a tag this browser refuses: its own language next, then plain commas
      }
    }
  }
  return names.join(', ');
}

export function progress(items: readonly { done: boolean }[]): { done: number; total: number } {
  return { done: items.filter(i => i.done).length, total: items.length };
}

/** A label's colour, the same on every device and for every reader: from its words. */
export function labelHue(label: string): number {
  let hash = 0;
  for (const ch of label.toLowerCase()) hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) | 0;
  return Math.abs(hash) % 360;
}

/** One or two letters for a person's badge, from their name or address. */
export function initialsOf(name: string): string {
  const words = name.replace(/@.*$/, '').split(/[\s._-]+/).filter(Boolean);
  const first = (w: string) => Array.from(w)[0] ?? '';
  const letters = words.length >= 2 ? first(words[0]) + first(words[words.length - 1]) : first(words[0] ?? name);
  return letters.toUpperCase() || '?';
}
