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
 * The PDF viewer's arithmetic (components/PdfViewer.tsx), apart from pdf.js
 * so it can be tested without a browser.
 *
 * Pages stand in one column, every page drawn at the same scale, so a
 * landscape page is wider than a portrait one, as on paper. At zoom 1 the
 * widest page fills the width (up to PDF_FIT_MAX on a big screen); zoom goes
 * up to PDF_ZOOM_MAX, and the column then scrolls both ways.
 */
import { t } from './i18n';

export const PDF_ZOOM_MIN = 1;
export const PDF_ZOOM_MAX = 4;
/** Between pages and around them, in CSS pixels. */
export const PDF_PAGE_GAP = 12;
/** The widest a page is at zoom 1 (a wide desktop window). */
export const PDF_FIT_MAX = 880;
/** The most pixels one page's canvas holds: iOS draws nothing on a canvas
 *  above about 16.7 million, so a deep zoom draws a little softer instead. */
export const PDF_MAX_CANVAS_PIXELS = 16_000_000;
/** A PDF card's thumbnail, in CSS pixels across. */
export const PDF_THUMB_WIDTH = 240;
/** PDFs up to this size load when the Attachments dialog shows them, for their
 *  thumbnail: drawing one means reading the whole file. */
export const PDF_THUMB_MAX_BYTES = 10 * 1024 * 1024;

export function isPdf(contentType: string): boolean {
  return contentType === 'application/pdf';
}

export function clampZoom(z: number): number {
  if (!Number.isFinite(z)) return PDF_ZOOM_MIN;
  return Math.min(PDF_ZOOM_MAX, Math.max(PDF_ZOOM_MIN, z));
}

/** The widest page's width at zoom 1, for a viewer this wide. */
export function fitWidth(containerWidth: number): number {
  return Math.max(120, Math.min(containerWidth - 2 * PDF_PAGE_GAP, PDF_FIT_MAX));
}

/** CSS pixels per PDF point: the widest page (`widestPt`) at `fit` × `zoom`. */
export function pageScale(fit: number, zoom: number, widestPt: number): number {
  return widestPt > 0 ? (fit * clampZoom(zoom)) / widestPt : 1;
}

/**
 * The device pixels per CSS pixel to draw a page at: the screen's, unless that
 * would pass `maxPixels`, then as many as fit.
 */
export function pixelRatio(cssWidth: number, cssHeight: number, dpr: number, maxPixels = PDF_MAX_CANVAS_PIXELS): number {
  const area = cssWidth * cssHeight;
  if (!(area > 0)) return 1;
  return Math.max(0.1, Math.min(dpr > 0 ? dpr : 1, Math.sqrt(maxPixels / area)));
}

/** Each page's top, for pages this tall, with the gaps. */
export function pageTops(heights: number[]): number[] {
  const tops: number[] = [];
  let y = PDF_PAGE_GAP;
  for (const h of heights) {
    tops.push(y);
    y += h + PDF_PAGE_GAP;
  }
  return tops;
}

/** The page (0-based) at height `y` of the column: the last one starting at or above it. */
export function pageAt(tops: number[], y: number): number {
  let lo = 0;
  let hi = tops.length - 1;
  if (hi < 0) return 0;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (tops[mid] <= y) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * The page the bar counts: the one a third of the way down the screen, or the
 * last one once the column is scrolled to its end (a short last page can sit
 * whole below that point on a phone, and must still count as reached).
 */
export function currentPage(tops: number[], scrollTop: number, clientHeight: number, scrollHeight: number): number {
  if (tops.length === 0) return 0;
  if (scrollTop > 0 && scrollTop + clientHeight >= scrollHeight - 2) return tops.length - 1;
  return pageAt(tops, scrollTop + clientHeight * 0.3);
}

/**
 * Where to scroll after zooming by `factor`, so the point `at` (from the
 * viewer's edge) stays over the same spot of the page.
 */
export function zoomScroll(scroll: number, at: number, factor: number): number {
  return Math.max(0, (scroll + at) * factor - at);
}

/** What the viewer says when a PDF will not open. */
export function pdfFailureText(errorName: string | undefined): string {
  return errorName === 'PasswordException' ? t('pdf.hasPassword') : t('pdf.couldNotOpen');
}
