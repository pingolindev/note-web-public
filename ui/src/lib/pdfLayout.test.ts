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
  PDF_FIT_MAX, PDF_MAX_CANVAS_PIXELS, PDF_PAGE_GAP, PDF_ZOOM_MAX,
  clampZoom, currentPage, fitWidth, isPdf, pageAt, pageScale, pageTops, pdfFailureText, pixelRatio, zoomScroll,
} from './pdfLayout';

describe('pdfLayout', () => {
  it('knows a PDF by its type', () => {
    expect(isPdf('application/pdf')).toBe(true);
    expect(isPdf('image/png')).toBe(false);
  });

  it('keeps zoom between 1 and the most', () => {
    expect(clampZoom(0.3)).toBe(1);
    expect(clampZoom(2.5)).toBe(2.5);
    expect(clampZoom(99)).toBe(PDF_ZOOM_MAX);
    expect(clampZoom(NaN)).toBe(1);
  });

  it('fits the widest page to the width, up to a desktop cap', () => {
    expect(fitWidth(390)).toBe(390 - 2 * PDF_PAGE_GAP);
    expect(fitWidth(2560)).toBe(PDF_FIT_MAX);
    expect(fitWidth(50)).toBe(120);
  });

  it('draws every page at one scale, so a wider page stays wider', () => {
    const s = pageScale(366, 1, 612);
    expect(612 * s).toBeCloseTo(366);
    expect(pageScale(366, 2, 612)).toBeCloseTo(2 * s);
    expect(pageScale(366, 1, 0)).toBe(1);
  });

  it("draws at the screen's density unless the canvas would pass the cap", () => {
    expect(pixelRatio(366, 474, 3)).toBe(3);
    const r = pixelRatio(1464, 1894, 3); // zoom 4 on a phone
    expect(1464 * r * 1894 * r).toBeLessThanOrEqual(PDF_MAX_CANVAS_PIXELS + 1);
    expect(r).toBeLessThan(3);
    expect(pixelRatio(0, 100, 2)).toBe(1);
  });

  it('finds the page at a height of the column', () => {
    const tops = pageTops([100, 100, 50]);
    expect(tops).toEqual([PDF_PAGE_GAP, 100 + 2 * PDF_PAGE_GAP, 200 + 3 * PDF_PAGE_GAP]);
    expect(pageAt(tops, 0)).toBe(0);
    expect(pageAt(tops, tops[1] - 1)).toBe(0);
    expect(pageAt(tops, tops[1])).toBe(1);
    expect(pageAt(tops, 10_000)).toBe(2);
    expect(pageAt([], 50)).toBe(0);
  });

  it('counts the last page once the column is scrolled to its end', () => {
    // On a phone: portrait 336, landscape 260, portrait 336 tall in a 650 px
    // viewer. At the end, a third of the way down is still page 2.
    const tops = pageTops([336, 260, 336]);
    const scrollHeight = tops[2] + 336 + PDF_PAGE_GAP;
    const end = scrollHeight - 650;
    expect(pageAt(tops, end + 650 * 0.3)).toBe(1);
    expect(currentPage(tops, end, 650, scrollHeight)).toBe(2);
    expect(currentPage(tops, 0, 650, scrollHeight)).toBe(0);
    // A document shorter than the screen does not scroll: its first page.
    expect(currentPage(pageTops([100]), 0, 650, 124)).toBe(0);
    expect(currentPage([], 0, 650, 0)).toBe(0);
  });

  it('keeps the point under the fingers still while zooming', () => {
    // 100 px scrolled, fingers 200 px from the edge: the page spot is at 300.
    // Twice as big, that spot is at 600, so the viewer scrolls to 400.
    expect(zoomScroll(100, 200, 2)).toBe(400);
    expect(zoomScroll(400, 200, 0.5)).toBe(100);
    expect(zoomScroll(0, 10, 0.5)).toBe(0);
  });

  it('says why a PDF will not open, in one line', () => {
    expect(pdfFailureText('PasswordException')).toBe('This PDF has a password.');
    expect(pdfFailureText('InvalidPDFException')).toBe("Couldn't open this PDF.");
    expect(pdfFailureText(undefined)).toBe("Couldn't open this PDF.");
  });
});
