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
 * What the note window's image strip and full-screen viewer decide, kept free
 * of Solid and the network so it can be tested on its own.
 *
 * The strip shows a note's images and
 * videos above its text, not only inside
 * the Attachments dialog; tapping one opens
 * the viewer, where it is shown full size.
 */

import type { UploadProgress } from './attachmentUpload';
import { t } from './i18n';

/** The fields of a shown attachment these decisions read. */
export interface MediaCandidate {
  contentType: string;
  size: number;
  blobUrl?: string;
  /** False when its metadata opened under no key. */
  openedOk: boolean;
  /** Opened only under a retired key (attachmentTrust.ts). */
  unconfirmed: boolean;
}

export const isImage = (contentType: string) => contentType.startsWith('image/');
export const isVideo = (contentType: string) => contentType.startsWith('video/');

// --- HEIC --------------------------------------------------------------------
// An iPhone's camera saves HEIC, which only Safari (and so the iOS app) can
// show. A HEIC photo is turned into a JPEG as it is added wherever the browser
// can read it, so it then shows everywhere; elsewhere the original is kept,
// and it is a file to download rather than an image in the strip.

const HEIC_TYPES = ['image/heic', 'image/heif', 'image/heic-sequence', 'image/heif-sequence'];
const HEIC_NAME = /\.(heic|heif)$/i;

/** By type, or by name: some systems give a .heic file no type at all. */
export const isHeic = (f: { name: string; type: string }) =>
  HEIC_TYPES.includes(f.type.toLowerCase()) || HEIC_NAME.test(f.name);

export const isHeicType = (contentType: string) => HEIC_TYPES.includes(contentType.toLowerCase());

/** photo.HEIC → photo.jpg */
export const jpegName = (name: string) => `${name.replace(HEIC_NAME, '')}.jpg`;

/**
 * What to upload for `file`: a HEIC photo as the JPEG `toJpeg` makes of it,
 * or, where it cannot (the browser cannot read HEIC), the original, given its
 * type when the system gave it none. Anything else as it is.
 */
export async function prepareForUpload(file: File, toJpeg: (f: File) => Promise<File | null>): Promise<File> {
  if (!isHeic(file)) return file;
  const jpeg = await toJpeg(file).catch(() => null);
  if (jpeg) return jpeg;
  return file.type ? file : new File([file], file.name, { type: 'image/heic', lastModified: file.lastModified });
}

/**
 * What the strip shows: images and videos that opened under the note's current
 * key. A file flagged as opened only under a retired key stays in the
 * Attachments dialog, where it carries its warning and Keep/Delete; the strip
 * would show it as if nothing were wrong. A HEIC kept as HEIC stays there too:
 * most browsers cannot show it.
 */
export function inStrip(a: MediaCandidate): boolean {
  return a.openedOk && !a.unconfirmed
    && ((isImage(a.contentType) && !isHeicType(a.contentType)) || isVideo(a.contentType));
}

/**
 * Images up to this size load as soon as the note opens, so the strip shows
 * them. A phone photo is a few MB; anything bigger, and every video, loads
 * when the person opens it, so opening a note does not spend mobile data on
 * files nobody looked at.
 */
export const AUTOLOAD_IMAGE_MAX_BYTES = 20 * 1024 * 1024;

export function autoLoads(a: MediaCandidate): boolean {
  return inStrip(a) && isImage(a.contentType) && !a.blobUrl && a.size <= AUTOLOAD_IMAGE_MAX_BYTES;
}

/** The progress bar's fill for an upload step: null while the file is being
 *  sealed (no fraction to give), the share sent while sending, full once sent. */
export function progressFill(p: UploadProgress): number | null {
  if (p.phase === 'encrypt') return null;
  if (p.phase === 'upload') return Math.max(0, Math.min(1, p.fraction));
  return 1;
}

// --- Viewer gestures ---------------------------------------------------------

export const MIN_SCALE = 1;
export const MAX_SCALE = 4;
/** Double-tap zooms to this, at the point tapped. */
export const TAP_ZOOM_SCALE = 2.5;

export const clampScale = (s: number) => Math.max(MIN_SCALE, Math.min(MAX_SCALE, s));

/** A zoomed image may move only as far as keeps it covering its box: at scale
 *  s an image of width w can shift (s - 1) * w / 2 either way. */
export function clampPan(tx: number, ty: number, scale: number, w: number, h: number): { tx: number; ty: number } {
  const mx = ((scale - 1) * w) / 2;
  const my = ((scale - 1) * h) / 2;
  return { tx: Math.max(-mx, Math.min(mx, tx)), ty: Math.max(-my, Math.min(my, ty)) };
}

/**
 * Change the scale from `scale` to `next` keeping the point (px, py) where it
 * is on screen. Coordinates are relative to the box's centre, the transform is
 * translate(tx, ty) scale(scale) about that centre.
 */
export function zoomAt(
  scale: number, tx: number, ty: number, next: number, px: number, py: number,
): { scale: number; tx: number; ty: number } {
  const s = clampScale(next);
  const k = s / scale;
  return { scale: s, tx: px - (px - tx) * k, ty: py - (py - ty) * k };
}

/** A finished one-finger drag at scale 1: -1 for the previous item, 1 for the
 *  next, 0 when it was not a sideways swipe (too short, or mostly vertical). */
export function swipeStep(dx: number, dy: number, min = 50): -1 | 0 | 1 {
  if (Math.abs(dx) < min || Math.abs(dx) <= Math.abs(dy)) return 0;
  return dx < 0 ? 1 : -1;
}

/** What a file that could not be had says: offline, or out of reach. */
export function notHereText(online: boolean): string {
  return online ? t('attachments.couldNotLoad') : t('attachments.notAvailableOffline');
}

/** The parts of a shown attachment a list draws from. */
interface ShownRow {
  id: string;
  card: string;
  filename: string;
  contentType: string;
  size: number;
  blobUrl?: string;
  opened: unknown;
  unconfirmed: boolean;
}

/**
 * Rows that did not change keep last time's object. The list is rebuilt each
 * time any file finishes loading; a list keyed on its rows (Solid's <For>)
 * then keeps the DOM of the unchanged ones, so a recording or video playing in
 * one is not torn down because another file arrived.
 */
export function reuseRows<T extends ShownRow>(previous: ReadonlyMap<string, T>, rows: T[]): T[] {
  return rows.map((row) => {
    const was = previous.get(row.card);
    return was
      && was.id === row.id
      && was.filename === row.filename
      && was.contentType === row.contentType
      && was.size === row.size
      && was.blobUrl === row.blobUrl
      && was.unconfirmed === row.unconfirmed
      && !!was.opened === !!row.opened
      ? was
      : row;
  });
}
