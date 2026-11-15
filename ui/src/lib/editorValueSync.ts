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
 * Keeps an editor's document in step with its parent's controlled `value`
 * without ever writing the parent's echo of the editor's own edit back in.
 *
 * The editor reports each edit to its parent (`onChange`), the parent stores
 * it, and its `value` prop changes to that same text. The old sync answered
 * every such change by queueing "make the doc equal to THIS value" for after
 * the current task, with the value captured at that moment. Two edits inside
 * one task (an Android keyboard's delete, for one) therefore queued two
 * entries holding different texts. The first found the doc on the newer text
 * and replaced it with the older one, which the editor reported, which queued
 * another entry; the second put the newer text back, and so on. That loop
 * never leaves the microtask queue: the page stops painting and answering
 * input, and the keyboard waiting on it is declared not responding.
 *
 * Here an echo is recognised and skipped, and a genuine outside change (a
 * reset, a note loading) is applied as the parent's value is when the queued
 * step runs, never a value captured earlier.
 */
export interface ValueSyncHost {
  /** The editor's current text. */
  doc(): string;
  /** The parent's value as it is now. */
  value(): string;
  /** Make the editor's whole doc this text. */
  replace(text: string): void;
  /** Run `fn` after the current task's synchronous work. */
  defer(fn: () => void): void;
}

export interface ValueSync {
  /** The editor reported this text to its parent. */
  emitted(text: string): void;
  /** The parent's value changed to this text. */
  changed(value: string): void;
}

export function createValueSync(host: ValueSyncHost): ValueSync {
  let lastEmitted: string | null = null;
  return {
    emitted(text) {
      lastEmitted = text;
    },
    changed(value) {
      // The parent storing what the editor just said: nothing to sync. The
      // parent stores the very string the editor passed, so this compare is
      // a pointer check, not a scan of the note.
      if (value === lastEmitted) return;
      host.defer(() => {
        const latest = host.value();
        if (latest === lastEmitted || latest === host.doc()) return;
        host.replace(latest);
      });
    },
  };
}
