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
 * What the PDF viewer must never do, pinned in its source (pdf.js cannot run
 * under vitest's node environment). A PDF is an end-to-end encrypted file:
 * opened, it must not reach for anything outside the page.
 *
 *  - pdf.js is handed the decrypted bytes (`data`), never a URL to fetch;
 *  - no XFA forms, and no text or annotation layer (a link in a PDF is never
 *    followed, a form never filled);
 *  - QuickJS (scripts inside PDFs) is not shipped.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';

const UI = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(UI, p), 'utf-8');

describe('the PDF viewer, by its source', () => {
  const view = read('src/lib/pdfView.ts');
  const viewer = read('src/components/PdfViewer.tsx');

  it('hands pdf.js the bytes, never a URL, with XFA off', () => {
    const calls = view.match(/getDocument\(\{[\s\S]*?\}\)/g) ?? [];
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatch(/\n\s*data,\n/);
    expect(calls[0]).not.toMatch(/\burl\s*:/);
    expect(calls[0]).toMatch(/enableXfa: false/);
  });

  it('draws canvases only: no text or annotation layer, no link service', () => {
    for (const src of [view, viewer]) {
      expect(src).not.toMatch(/TextLayer|AnnotationLayer|LinkService|pdf_viewer/);
    }
  });

  it('reads PDFs from this file only, through pdfView', () => {
    const importers = ['src/components/PdfViewer.tsx', 'src/lib/attachmentStore.ts']
      .filter(p => read(p).includes("import('../lib/pdfView')") || read(p).includes("import('./pdfView')"));
    expect(importers.sort()).toEqual(['src/components/PdfViewer.tsx', 'src/lib/attachmentStore.ts']);
    expect(viewer).not.toMatch(/from 'pdfjs-dist/);
  });

  it('ships no PDF script engine', () => {
    const copy = read('scripts/copy-pdfjs-data.mjs');
    const wasm = /\['wasm', \(n\) => (\[[^\]]*\])/.exec(copy)?.[1] ?? '';
    expect(wasm).toContain('openjpeg.wasm');
    expect(wasm.toLowerCase()).not.toContain('quickjs');
    expect(copy).not.toMatch(/quickjs-eval/);
  });
});
