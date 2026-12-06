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
 * Which received notes' images the reader accepted (lib/receivedImages.ts),
 * kept per account on this device and read once the tab's account is known.
 */
import { createSignal } from 'solid-js';
import { getTabAccount, scopedGetItem, scopedSetItem } from '../lib/account';
import { imagesShownFor, parseShown, withShown, type ReceivedNote } from '../lib/receivedImages';
import { notebooksStore } from './notebooks';

const STORE_KEY = 'pingolin_note_images_shown';

const [list, setList] = createSignal<string[]>([]);
let readFor: string | null = null;

/** The kept list, read for the tab's account on first use. */
function shownList(): string[] {
  const account = getTabAccount();
  if (account && account !== readFor) {
    readFor = account;
    setList(parseShown(scopedGetItem(STORE_KEY)));
  }
  return list();
}

export const receivedImagesStore = {
  /** Whether a note's images may be shown (reactive). */
  shown(note: ReceivedNote): boolean {
    return imagesShownFor(note, {
      ownNotebook: (id) => notebooksStore.notebookOpenedVia(id) === 'vault',
      acceptedNotebook: (id) => notebooksStore.isNotebookAccepted(id),
      shown: new Set(shownList()),
    });
  },
  /** The reader chose "Show images" on this note. */
  show(noteId: string): void {
    const next = withShown(shownList(), noteId);
    setList(next);
    try { scopedSetItem(STORE_KEY, JSON.stringify(next)); } catch { /* kept for this page only */ }
  },
};
