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
import { COVER_MAX_BASE64, coverStep, parseCover, type NoteCover } from './noteCover';

/** A note's cover on its card (lib/noteCover.ts). */

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';
const cover = (id: string): NoteCover => ({ attachment_id: id, mime: 'image/jpeg', data: 'AAAA', w: 320, h: 240 });

describe('reading a cover from a document (maybe someone else’s)', () => {
  it('takes the exact shape', () => {
    expect(parseCover(cover(A))).toEqual(cover(A));
  });
  it('refuses anything else: other types, bad ids, odd sizes, oversized or non-base64 data', () => {
    expect(parseCover(null)).toBeNull();
    expect(parseCover({ ...cover(A), mime: 'image/svg+xml' })).toBeNull();
    expect(parseCover({ ...cover(A), attachment_id: 'x' })).toBeNull();
    expect(parseCover({ ...cover(A), w: 0 })).toBeNull();
    expect(parseCover({ ...cover(A), h: 5000 })).toBeNull();
    expect(parseCover({ ...cover(A), w: 10.5 })).toBeNull();
    expect(parseCover({ ...cover(A), data: 'A'.repeat(COVER_MAX_BASE64 + 4) })).toBeNull();
    expect(parseCover({ ...cover(A), data: '<script>' })).toBeNull();
  });
});

describe('what the note window does about the cover', () => {
  it('nothing until the attachment list is known: "no images yet" is not "no images"', () => {
    expect(coverStep(cover(A), false, [])).toEqual({ do: 'keep' });
  });
  it('makes one from the first loaded image', () => {
    expect(coverStep(null, true, [{ id: A, blobUrl: 'blob:a' }, { id: B, blobUrl: 'blob:b' }]))
      .toEqual({ do: 'make', attachmentId: A, blobUrl: 'blob:a' });
  });
  it('keeps one made from that image', () => {
    expect(coverStep(cover(A), true, [{ id: A, blobUrl: 'blob:a' }])).toEqual({ do: 'keep' });
  });
  it('replaces it when the first image changed (the old one deleted)', () => {
    expect(coverStep(cover(A), true, [{ id: B, blobUrl: 'blob:b' }]))
      .toEqual({ do: 'make', attachmentId: B, blobUrl: 'blob:b' });
  });
  it('clears it when the note has no image left', () => {
    expect(coverStep(cover(A), true, [])).toEqual({ do: 'clear' });
    expect(coverStep(null, true, [])).toEqual({ do: 'keep' });
  });
  it('waits while no image is loaded yet', () => {
    expect(coverStep(null, true, [{ id: A }])).toEqual({ do: 'keep' });
  });
  it('does not flap: a cover of an image still in the note stays until the first one is loaded', () => {
    expect(coverStep(cover(C), true, [{ id: A }, { id: B, blobUrl: 'blob:b' }, { id: C, blobUrl: 'blob:c' }]))
      .toEqual({ do: 'keep' });
    expect(coverStep(cover(C), true, [{ id: A, blobUrl: 'blob:a' }, { id: C, blobUrl: 'blob:c' }]))
      .toEqual({ do: 'make', attachmentId: A, blobUrl: 'blob:a' });
  });
});
