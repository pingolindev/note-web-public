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
 * The binding of a note's editor to its live text (y-codemirror.next), loaded
 * once and then at hand. The note window loads it while its session joins, so
 * the editor is bound in the same task that hands it the joined text: nothing
 * typed and nothing a peer sends can fall between the two.
 */
export type YCollab = typeof import('y-codemirror.next').yCollab;

let loaded: YCollab | null = null;
let loading: Promise<YCollab> | null = null;

/** The binding, loading it the first time. */
export function loadCollabBinding(): Promise<YCollab> {
  if (loaded) return Promise.resolve(loaded);
  loading ??= import('y-codemirror.next').then(
    m => (loaded = m.yCollab),
    e => {
      // Asked again next time: a chunk that did not come is not gone for good.
      loading = null;
      throw e;
    },
  );
  return loading;
}

/** The binding when it has loaded, or null. */
export function collabBindingNow(): YCollab | null {
  return loaded;
}
