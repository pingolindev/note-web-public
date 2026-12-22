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

import { t } from './i18n';

/**
 * A note's own images,
 * shown in its text.
 *
 * The text holds a reference, alone on its line:
 *
 *     ![photo.jpg](attachment:3f6c0b2a-…)
 *
 * Markdown's image syntax, so another Markdown reader shows the name, and an
 * attachment id where a URL would be: the image is the note's own attachment,
 * opened under the note's key like any other, never fetched from anywhere
 * (an image from a URL keeps showing its name only: fetching it would tell
 * that host who reads the note). The editor draws the image in place of the
 * line (NoteEditor's inline image field); a card shows nothing for it (its
 * cover shows the note's first image); the photo strip leaves it out.
 */

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

/** One reference alone on its line: [1] the name, [2] the attachment id. */
export const INLINE_IMAGE_LINE = new RegExp(`^\\s*!\\[([^\\]\\n]*)\\]\\(attachment:(${UUID})\\)\\s*$`, 'i');

/** A reference anywhere in text (for rewriting ids). */
const INLINE_IMAGE_ANY = new RegExp(`(!\\[[^\\]\\n]*\\]\\(attachment:)(${UUID})(\\))`, 'gi');

/** The reference for an attachment: its name kept to what the syntax can hold. */
export function inlineImageRef(id: string, name: string): string {
  // Written into the note: a nameless image is called that in the language shown.
  const alt = name.replace(/[[\]\n\r\\]/g, ' ').replace(/\s+/g, ' ').trim() || t('editor.imageFallback');
  return `![${alt}](attachment:${id.toLowerCase()})`;
}

/** The ids of the attachments the text shows, lowercased. */
export function inlineImageIds(text: string): Set<string> {
  const ids = new Set<string>();
  for (const line of text.split('\n')) {
    const m = INLINE_IMAGE_LINE.exec(line);
    if (m) ids.add(m[2].toLowerCase());
  }
  return ids;
}

/** The text with each reference's id replaced as `ids` says (a restore's new ids). */
export function rewriteInlineIds(text: string, ids: ReadonlyMap<string, string>): string {
  if (ids.size === 0) return text;
  return text.replace(INLINE_IMAGE_ANY, (whole, head: string, id: string, tail: string) => {
    const next = ids.get(id.toLowerCase());
    return next ? `${head}${next}${tail}` : whole;
  });
}
