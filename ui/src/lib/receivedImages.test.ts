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

import { describe, it, expect } from 'vitest';
import { SHOWN_MAX, imagesHiddenText, imagesShownFor, isVisual, parseShown, showImagesText, withShown } from './receivedImages';

const reader = (over: Partial<{ own: string[]; accepted: string[]; shown: string[] }> = {}) => ({
  ownNotebook: (id: string) => (over.own ?? []).includes(id),
  acceptedNotebook: (id: string) => (over.accepted ?? []).includes(id),
  shown: new Set(over.shown ?? []),
});

describe("pictures in someone else's note", () => {
  it("show on the reader's own notes, always", () => {
    expect(imagesShownFor({ id: 'n1' }, reader())).toBe(true);
    expect(imagesShownFor({ id: 'n1', foreignOwner: false, notebookId: 'b9' }, reader())).toBe(true);
  });

  it("don't show on a received note until the reader accepts them", () => {
    expect(imagesShownFor({ id: 'n1', foreignOwner: true }, reader())).toBe(false);
    expect(imagesShownFor({ id: 'n1', foreignOwner: true, notebookId: 'b1' }, reader()), 'a notebook not accepted').toBe(false);
  });

  it('show once accepted: on the note, or by being in a notebook the reader owns or accepted', () => {
    expect(imagesShownFor({ id: 'N1', foreignOwner: true }, reader({ shown: ['n1'] })), 'any case').toBe(true);
    expect(imagesShownFor({ id: 'n1', foreignOwner: true, notebookId: 'b1' }, reader({ accepted: ['b1'] }))).toBe(true);
    expect(imagesShownFor({ id: 'n1', foreignOwner: true, notebookId: 'b1' }, reader({ own: ['b1'] }))).toBe(true);
    expect(imagesShownFor({ id: 'n1', foreignOwner: true, notebookId: 'b2' }, reader({ accepted: ['b1'] }))).toBe(false);
  });

  it('are images, videos and PDF pages, not other files', () => {
    for (const t of ['image/jpeg', 'image/heic', 'video/mp4', 'application/pdf']) expect(isVisual(t)).toBe(true);
    for (const t of ['audio/mpeg', 'text/plain', 'application/zip', '']) expect(isVisual(t)).toBe(false);
  });

  it("keep the reader's choices per note, newest last, at most SHOWN_MAX", () => {
    expect(parseShown(null)).toEqual([]);
    expect(parseShown('not json')).toEqual([]);
    expect(parseShown('{"a":1}')).toEqual([]);
    expect(parseShown('["A", 3, "b"]')).toEqual(['a', 'b']);
    expect(withShown(['a', 'b'], 'A')).toEqual(['b', 'a']);
    const many = Array.from({ length: SHOWN_MAX }, (_, i) => `n${i}`);
    const next = withShown(many, 'new');
    expect(next).toHaveLength(SHOWN_MAX);
    expect(next[0]).toBe('n1');
    expect(next[SHOWN_MAX - 1]).toBe('new');
  });

  it('say so in a line and a button', () => {
    expect(imagesHiddenText()).toBe('Images in this note are hidden.');
    expect(showImagesText()).toBe('Show images');
  });
});
