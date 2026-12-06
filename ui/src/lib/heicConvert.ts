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

import { jpegName } from './attachmentMedia';

/**
 * Safari's canvas refuses (or silently blanks) anything past about 16.7
 * million pixels, so a bigger photo is scaled down to this many first. A
 * 12 MP phone photo fits whole; a 48 MP one comes out at 16 MP.
 */
const MAX_PIXELS = 16_000_000;

/**
 * Turn an image the browser can read into a JPEG (lib/attachmentMedia.ts
 * prepareForUpload, for a HEIC photo). Null where the browser cannot read it:
 * every browser but Safari, for HEIC. Drawing it drops the photo's metadata,
 * its location included.
 */
export async function toJpeg(file: File): Promise<File | null> {
  if (typeof createImageBitmap !== 'function') return null;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return null;
  }
  try {
    const scale = Math.min(1, Math.sqrt(MAX_PIXELS / (bitmap.width * bitmap.height)));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const g = canvas.getContext('2d');
    if (!g) return null;
    g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>(res => canvas.toBlob(res, 'image/jpeg', 0.9));
    if (!blob || blob.size === 0) return null;
    return new File([blob], jpegName(file.name), { type: 'image/jpeg', lastModified: file.lastModified });
  } catch {
    return null;
  } finally {
    bitmap.close();
  }
}
