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
 * Images in a note someone else shared are not shown until the reader accepts
 * them (UK Online Safety Act: Ofcom's codes on unsolicited images). Until then
 * the note's card shows no cover, and its window shows none of its images,
 * videos or PDF pages: nothing of them is even downloaded. The files are
 * still listed by name, and can be saved.
 *
 * Accepted: the note is the reader's own; it is in a notebook the reader owns
 * or accepted (being in the notebook is the acceptance); or the reader chose
 * "Show images" on this note, which is kept on this device for this account.
 */

import { t } from './i18n';

/** What the rule reads of a note. */
export interface ReceivedNote {
  id: string;
  /** The note is someone else's, shared with the reader. */
  foreignOwner?: boolean;
  notebookId?: string | null;
}

/** What the rule reads of the reader. */
export interface ImageAcceptance {
  /** A notebook the reader owns. */
  ownNotebook: (id: string) => boolean;
  /** A notebook whose invitation the reader accepted. */
  acceptedNotebook: (id: string) => boolean;
  /** Notes the reader chose "Show images" on. */
  shown: ReadonlySet<string>;
}

/** Whether a note's images may be shown. */
export function imagesShownFor(note: ReceivedNote, reader: ImageAcceptance): boolean {
  if (note.foreignOwner !== true) return true;
  const book = note.notebookId;
  if (book && (reader.ownNotebook(book) || reader.acceptedNotebook(book))) return true;
  return reader.shown.has(note.id.toLowerCase());
}

/** A file whose content is a picture: an image, a video, a PDF's pages. */
export function isVisual(contentType: string): boolean {
  return contentType.startsWith('image/') || contentType.startsWith('video/') || contentType === 'application/pdf';
}

/** The line said where a received note's pictures are held back. */
export function imagesHiddenText(): string {
  return t('inbox.imagesHidden');
}

/** The button beside it. */
export function showImagesText(): string {
  return t('inbox.showImages');
}

/** How many notes' choices are kept; the oldest go first. */
export const SHOWN_MAX = 5000;

/** The kept list, read leniently: anything that isn't a list of strings is empty. */
export function parseShown(raw: string | null): string[] {
  try {
    const list: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string').map(x => x.toLowerCase()) : [];
  } catch {
    return [];
  }
}

/** The list with `noteId` added last, at most SHOWN_MAX long. */
export function withShown(list: readonly string[], noteId: string): string[] {
  const id = noteId.toLowerCase();
  return [...list.filter(x => x !== id), id].slice(-SHOWN_MAX);
}
