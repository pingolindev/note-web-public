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

import { describe, expect, it } from 'vitest';
import {
  AUTOLOAD_IMAGE_MAX_BYTES, autoLoads, clampPan, clampScale, inStrip, isHeic, jpegName, MAX_SCALE,
  prepareForUpload, progressFill, swipeStep, zoomAt,
  type MediaCandidate,
  reuseRows,
} from './attachmentMedia';

/** The note window's image strip and viewer (lib/attachmentMedia.ts). */

const att = (over: Partial<MediaCandidate> = {}): MediaCandidate => ({
  contentType: 'image/jpeg', size: 2_000_000, openedOk: true, unconfirmed: false, ...over,
});

describe('what the strip shows', () => {
  it('images and videos that opened under the current key', () => {
    expect(inStrip(att())).toBe(true);
    expect(inStrip(att({ contentType: 'video/mp4' }))).toBe(true);
  });
  it('not other files, which stay in the Attachments dialog', () => {
    expect(inStrip(att({ contentType: 'application/pdf' }))).toBe(false);
    expect(inStrip(att({ contentType: 'text/plain' }))).toBe(false);
  });
  it('not a file flagged as opened only under a retired key, nor one that opened under none', () => {
    expect(inStrip(att({ unconfirmed: true }))).toBe(false);
    expect(inStrip(att({ openedOk: false, contentType: '' }))).toBe(false);
  });
});

describe('what loads as soon as the note opens', () => {
  it('a strip image up to the cap, once', () => {
    expect(autoLoads(att())).toBe(true);
    expect(autoLoads(att({ size: AUTOLOAD_IMAGE_MAX_BYTES }))).toBe(true);
    expect(autoLoads(att({ blobUrl: 'blob:x' }))).toBe(false);
  });
  it('not a bigger image, not a video, not anything outside the strip', () => {
    expect(autoLoads(att({ size: AUTOLOAD_IMAGE_MAX_BYTES + 1 }))).toBe(false);
    expect(autoLoads(att({ contentType: 'video/mp4', size: 1000 }))).toBe(false);
    expect(autoLoads(att({ unconfirmed: true }))).toBe(false);
  });
});

describe('the upload bar', () => {
  it('has no fill while sealing, the share sent while sending, and is full after', () => {
    expect(progressFill({ phase: 'encrypt' })).toBeNull();
    expect(progressFill({ phase: 'upload', fraction: 0.37 })).toBe(0.37);
    expect(progressFill({ phase: 'upload', fraction: 1.2 })).toBe(1);
    expect(progressFill({ phase: 'register' })).toBe(1);
  });
});

describe('HEIC photos', () => {
  it('are recognised by type, or by name when the system gave no type', () => {
    expect(isHeic({ name: 'IMG_1.HEIC', type: 'image/heic' })).toBe(true);
    expect(isHeic({ name: 'x.heif', type: '' })).toBe(true);
    expect(isHeic({ name: 'x', type: 'image/heif' })).toBe(true);
    expect(isHeic({ name: 'x.jpg', type: 'image/jpeg' })).toBe(false);
  });
  it('become name.jpg', () => {
    expect(jpegName('IMG_0001.HEIC')).toBe('IMG_0001.jpg');
    expect(jpegName('a.b.heif')).toBe('a.b.jpg');
  });
  it('go up as the JPEG the browser made of them', async () => {
    const heic = new File([new Uint8Array([1, 2, 3])], 'IMG.HEIC', { type: 'image/heic' });
    const jpeg = new File([new Uint8Array([4])], 'IMG.jpg', { type: 'image/jpeg' });
    expect(await prepareForUpload(heic, async () => jpeg)).toBe(jpeg);
  });
  it('go up as they are where the browser cannot read them, with their type', async () => {
    const typed = new File([new Uint8Array([1])], 'a.heic', { type: 'image/heic' });
    expect(await prepareForUpload(typed, async () => null)).toBe(typed);
    const untyped = new File([new Uint8Array([1])], 'b.heif', { type: '' });
    const sent = await prepareForUpload(untyped, async () => { throw new Error('cannot read'); });
    expect(sent.type).toBe('image/heic');
    expect(sent.name).toBe('b.heif');
  });
  it('anything else goes up untouched, the converter never asked', async () => {
    const png = new File([new Uint8Array([1])], 'a.png', { type: 'image/png' });
    let asked = false;
    expect(await prepareForUpload(png, async () => { asked = true; return null; })).toBe(png);
    expect(asked).toBe(false);
  });
  it('a HEIC kept as HEIC is a file to download, not a picture in the strip', () => {
    expect(inStrip(att({ contentType: 'image/heic' }))).toBe(false);
    expect(autoLoads(att({ contentType: 'image/heif' }))).toBe(false);
  });
});

describe('viewer gestures', () => {
  it('scale stays between 1x and the maximum', () => {
    expect(clampScale(0.5)).toBe(1);
    expect(clampScale(9)).toBe(MAX_SCALE);
  });
  it('a zoomed image cannot be dragged off its box; at 1x it cannot move at all', () => {
    expect(clampPan(500, -500, 2, 400, 300)).toEqual({ tx: 200, ty: -150 });
    expect(clampPan(30, 30, 1, 400, 300)).toEqual({ tx: 0, ty: 0 });
  });
  it('zooming keeps the point under the finger where it is', () => {
    const z = zoomAt(1, 0, 0, 2, 100, 50);
    // The point (100, 50) maps to tx + 100 * scale on screen: still at 100.
    expect(z.tx + 100 * z.scale).toBe(100);
    expect(z.ty + 50 * z.scale).toBe(50);
    expect(zoomAt(1, 0, 0, 10, 0, 0).scale).toBe(MAX_SCALE);
  });
  it('a sideways swipe moves one item; a short or mostly vertical drag does not', () => {
    expect(swipeStep(-80, 10)).toBe(1);
    expect(swipeStep(80, -10)).toBe(-1);
    expect(swipeStep(30, 0)).toBe(0);
    expect(swipeStep(60, 90)).toBe(0);
  });

  describe('reuseRows', () => {
    const row = (card: string, extra: Record<string, unknown> = {}) => ({
      id: card.split(':')[0], card, filename: `${card}.m4a`, contentType: 'audio/mp4', size: 10,
      blobUrl: undefined as string | undefined, opened: {}, unconfirmed: false, ...extra,
    });

    it('keeps the object of a row that did not change, and takes the new one of a row that did', () => {
      const a1 = row('a:1');
      const b1 = row('b:1');
      const before = new Map([[a1.card, a1], [b1.card, b1]]);
      // b finished loading: a is the same row, b is new.
      const [a2, b2] = reuseRows(before, [row('a:1'), row('b:1', { blobUrl: 'blob:x' })]);
      expect(a2).toBe(a1);
      expect(b2).not.toBe(b1);
      expect(b2.blobUrl).toBe('blob:x');
    });

    it('takes the new row when its trust or its file changes, and for a new version', () => {
      const a1 = row('a:1');
      const before = new Map([[a1.card, a1]]);
      expect(reuseRows(before, [row('a:1', { unconfirmed: true })])[0]).not.toBe(a1);
      expect(reuseRows(before, [row('a:1', { opened: null })])[0]).not.toBe(a1);
      expect(reuseRows(before, [row('a:1', { filename: 'renamed.m4a' })])[0]).not.toBe(a1);
      expect(reuseRows(before, [row('a:2')])[0]).not.toBe(a1);
    });
  });
});

