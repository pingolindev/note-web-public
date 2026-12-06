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
 * A note's cover: a small copy of
 * its first image, shown at the
 * top of its card in the grid.
 *
 * It lives inside the note's encrypted document (`cover` in noteDocument), so
 * it is sealed under the same key as the note's words: share recipients see
 * it, a removal's re-key re-seals it with the rest, and the grid needs no
 * request of its own. Clients that do not know the field keep it as one of
 * another client's fields (web `extras`, Android `toJson`'s extras, iOS).
 *
 * The owner's note window makes it from an image it already holds, and keeps
 * it in step with the note's images: a new first image replaces it, and a
 * note left with no image loses it.
 */

export interface NoteCover {
  /** The attachment it was made from. */
  attachment_id: string;
  mime: 'image/jpeg';
  /** The JPEG, base64. */
  data: string;
  w: number;
  h: number;
}

/** The cover's longest side, in pixels: a card is at most ~280 CSS px wide,
 *  and this stays sharp on a 2x screen at the narrower phone width. */
export const COVER_MAX_SIDE = 320;
/** About 18 KB of JPEG; every image note's document carries it. */
export const COVER_MAX_BASE64 = 24_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/**
 * A cover read from a note's document, or null. The document may be another
 * person's (a shared note), so only the exact shape is taken: a JPEG, a sane
 * size, base64 data within the cap.
 */
export function parseCover(v: unknown): NoteCover | null {
  if (!v || typeof v !== 'object') return null;
  const c = v as Record<string, unknown>;
  if (typeof c.attachment_id !== 'string' || !UUID.test(c.attachment_id)) return null;
  if (c.mime !== 'image/jpeg') return null;
  if (typeof c.data !== 'string' || c.data.length === 0 || c.data.length > COVER_MAX_BASE64 || !BASE64.test(c.data)) return null;
  const okSide = (n: unknown) => typeof n === 'number' && Number.isInteger(n) && n > 0 && n <= COVER_MAX_SIDE;
  if (!okSide(c.w) || !okSide(c.h)) return null;
  return { attachment_id: c.attachment_id, mime: 'image/jpeg', data: c.data, w: c.w as number, h: c.h as number };
}

/** What the note window does about the cover, given what it knows. */
export type CoverStep =
  | { do: 'keep' }
  | { do: 'make'; attachmentId: string; blobUrl: string }
  | { do: 'clear' };

/**
 * `listed`: the note's attachment list has been read and its names opened
 * (before that, "no images" only means "not known yet", and clearing then
 * would wipe every cover as its note opens). `images`: the note's images in
 * order, with what is loaded of them.
 */
export function coverStep(
  current: NoteCover | null,
  listed: boolean,
  images: Array<{ id: string; blobUrl?: string }>,
): CoverStep {
  if (!listed) return { do: 'keep' };
  if (images.length === 0) return current ? { do: 'clear' } : { do: 'keep' };
  // The first image that is loaded: one too big to load with the note is
  // passed over rather than downloaded for a thumbnail.
  const source = images.find(i => !!i.blobUrl);
  if (!source) return { do: 'keep' };
  if (current && current.attachment_id === source.id) return { do: 'keep' };
  // A cover made from an image that is still in the note but no longer the
  // first loaded one stays, rather than flapping as images load.
  if (current && images.some(i => i.id === current.attachment_id) && !images[0].blobUrl) return { do: 'keep' };
  return { do: 'make', attachmentId: source.id, blobUrl: source.blobUrl! };
}

/** Draw the image at `blobUrl` into a cover. Null when it cannot be read. */
export async function makeCover(blobUrl: string, attachmentId: string): Promise<NoteCover | null> {
  const img = new Image();
  img.src = blobUrl;
  try {
    await img.decode();
  } catch {
    return null;
  }
  const w0 = img.naturalWidth, h0 = img.naturalHeight;
  if (!w0 || !h0) return null;
  const scale = Math.min(1, COVER_MAX_SIDE / Math.max(w0, h0));
  const w = Math.max(1, Math.round(w0 * scale));
  const h = Math.max(1, Math.round(h0 * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d');
  if (!g) return null;
  g.fillStyle = '#fff'; // a transparent PNG gets a white ground, as JPEG has no alpha
  g.fillRect(0, 0, w, h);
  g.drawImage(img, 0, 0, w, h);
  for (const quality of [0.7, 0.5, 0.35]) {
    const blob = await new Promise<Blob | null>(res => canvas.toBlob(res, 'image/jpeg', quality));
    if (!blob) return null;
    const data = toBase64(new Uint8Array(await blob.arrayBuffer()));
    if (data.length <= COVER_MAX_BASE64) return { attachment_id: attachmentId, mime: 'image/jpeg', data, w, h };
  }
  return null;
}

function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** An object URL for a cover's image (its `data`); the caller revokes it. */
export function coverObjectUrl(data: string): string {
  const bin = atob(data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
}
