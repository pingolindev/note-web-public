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
 * pdf.js, for the PDF viewer and the PDF cards' thumbnails. Imported only with
 * `import()`: its code (about 2 MB with the worker) is a chunk of its own,
 * fetched the first time a PDF is shown.
 *
 * The legacy build, not the modern one: the iOS app supports iOS 17.0, and the
 * modern build uses JavaScript that early iOS 17 lacks; the legacy one brings
 * what it needs.
 *
 * Nothing of a document is fetched. pdf.js is handed the decrypted file's bytes;
 * the only requests it makes are for its own data (scripts/copy-pdfjs-data.mjs),
 * from this origin. It draws pages to canvases only: no text or annotation
 * layer, so no link in a PDF is followed, no form is filled, and no script in
 * one runs (QuickJS is not even shipped).
 */
import {
  GlobalWorkerOptions,
  getDocument,
  version,
  type PDFDocumentProxy,
  type PDFPageProxy,
  type RenderTask,
} from 'pdfjs-dist/legacy/build/pdf.mjs';
import PdfWorker from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?worker';
import { PDF_THUMB_WIDTH, pixelRatio } from './pdfLayout';

export type { PDFDocumentProxy, PDFPageProxy, RenderTask };

/** Where scripts/copy-pdfjs-data.mjs puts pdf.js's data for this version. */
const DATA = `/assets/pdfjs-${version}/`;

let port: Worker | null = null;

/** One worker for every document, started with the first. */
function useWorker(): void {
  if (port) return;
  port = new PdfWorker();
  GlobalWorkerOptions.workerPort = port;
}

/** Open a PDF from its decrypted bytes. Rejects with pdf.js's own errors
 *  (`PasswordException`, `InvalidPDFException`, ...). */
export async function openPdf(file: Blob): Promise<PDFDocumentProxy> {
  useWorker();
  const data = new Uint8Array(await file.arrayBuffer());
  return getDocument({
    data,
    cMapUrl: `${DATA}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${DATA}standard_fonts/`,
    wasmUrl: `${DATA}wasm/`,
    iccUrl: `${DATA}iccs/`,
    enableXfa: false,
  }).promise;
}

/**
 * Draw `page` into `canvas`, `cssWidth` CSS pixels across, at the screen's
 * density (or less, for a canvas that would be too big: pdfLayout.pixelRatio).
 * The canvas's CSS size is the caller's.
 */
export function drawPage(page: PDFPageProxy, canvas: HTMLCanvasElement, cssWidth: number): RenderTask {
  const base = page.getViewport({ scale: 1 });
  const cssScale = cssWidth / base.width;
  const ratio = pixelRatio(cssWidth, base.height * cssScale, window.devicePixelRatio || 1);
  const viewport = page.getViewport({ scale: cssScale * ratio });
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  return page.render({ canvas, viewport });
}

/** The first page as a small JPEG, for the PDF's card; null if it will not draw. */
export async function pdfThumbnail(file: Blob): Promise<Blob | null> {
  const doc = await openPdf(file);
  try {
    const page = await doc.getPage(1);
    const canvas = document.createElement('canvas');
    await drawPage(page, canvas, PDF_THUMB_WIDTH).promise;
    return await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82));
  } finally {
    void doc.loadingTask.destroy();
  }
}
