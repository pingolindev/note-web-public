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

import { Component, Index, Show, createEffect, createMemo, createSignal, on, onCleanup, onMount } from 'solid-js';
import { Portal } from 'solid-js/web';
import type { AttachmentStore } from '../lib/attachmentStore';
import { notHereText } from '../lib/attachmentMedia';
import { registerBackHandler } from '../lib/backHandlers';
import {
  PDF_PAGE_GAP, clampZoom, currentPage, fitWidth, pageScale, pageTops, pdfFailureText, zoomScroll,
} from '../lib/pdfLayout';
import type { PDFDocumentProxy, RenderTask } from '../lib/pdfView';
import { t } from '../lib/i18n';

interface Props {
  store: AttachmentStore;
  /** The PDF's card: its attachment id and metadata version. */
  card: string;
  onClose: () => void;
}

type Size = { w: number; h: number };

/** Where a double tap or double click zooms to, and back. */
const DOUBLE_TAP_ZOOM = 2.5;

/**
 * A PDF attachment, full screen: its pages in one column
 * that scrolls, the page in view counted in the bar ("3
 * / 12"). Pinch, a trackpad pinch (ctrl + wheel) or a
 * double tap zooms; Download and Delete as for photos.
 *
 * pdf.js (lib/pdfView) is loaded with the first PDF. Only the pages near the
 * screen are drawn, and ones far from it let their canvas go, so a long PDF
 * holds a few pages' pixels at a time. Mounted on <body> like the photo viewer
 * (AttachmentViewer), with its keys, Escape and Android's back.
 */
const PdfViewer: Component<Props> = (props) => {
  const att = createMemo(() => props.store.items().find(a => a.card === props.card));
  const [doc, setDoc] = createSignal<PDFDocumentProxy | null>(null);
  const [sizes, setSizes] = createSignal<Size[]>([]);
  const [failure, setFailure] = createSignal<string | null>(null);
  const [zoom, setZoom] = createSignal(1);
  const [stageWidth, setStageWidth] = createSignal(0);
  const [current, setCurrent] = createSignal(0);
  let stage!: HTMLDivElement;
  let column: HTMLDivElement | undefined;
  let closeButton!: HTMLButtonElement;
  const canvases: HTMLCanvasElement[] = [];
  /** Each drawn page: the width it was drawn at, and the draw under way. */
  const drawn = new Map<number, { width: number; task: RenderTask | null }>();
  let drawPage: typeof import('../lib/pdfView').drawPage | null = null;
  let disposed = false;
  let opening = false;
  const returnFocus = document.activeElement as HTMLElement | null;

  const widest = createMemo(() => sizes().reduce((m, s) => Math.max(m, s.w), 0));
  const scale = createMemo(() => pageScale(fitWidth(stageWidth()), zoom(), widest()));
  const heights = createMemo(() => sizes().map(s => s.h * scale()));
  const tops = createMemo(() => pageTops(heights()));
  const columnWidth = createMemo(() => Math.max(stageWidth(), widest() * scale() + 2 * PDF_PAGE_GAP));
  const columnHeight = createMemo(() => {
    const pageTop = tops();
    const h = heights();
    return pageTop.length ? pageTop[pageTop.length - 1] + h[h.length - 1] + PDF_PAGE_GAP : 0;
  });

  // The file: decrypted if it is not held yet. Deleted, the viewer closes.
  createEffect(on(att, (a) => {
    if (!a) { props.onClose(); return; }
    if (!a.blobUrl) void props.store.load(a);
  }));

  const open = async (file: Blob) => {
    try {
      const pdf = await import('../lib/pdfView');
      const d = await pdf.openPdf(file);
      if (disposed) { void d.loadingTask.destroy(); return; }
      drawPage = pdf.drawPage;
      // Every page the first one's size until its own is read: most PDFs have
      // one size, and the first page shows without waiting for the rest.
      const first = (await d.getPage(1)).getViewport({ scale: 1 });
      setSizes(Array.from({ length: d.numPages }, () => ({ w: first.width, h: first.height })));
      setDoc(d);
      void readSizes(d, first.width, first.height);
    } catch (e) {
      if (!disposed) setFailure(pdfFailureText((e as { name?: string } | null)?.name));
    }
  };

  /** The other pages' own sizes, 32 at a time. One that will not read keeps the first page's. */
  const readSizes = async (d: PDFDocumentProxy, w: number, h: number) => {
    for (let n = 2; n <= d.numPages; n += 32) {
      const nums = Array.from({ length: Math.min(32, d.numPages - n + 1) }, (_, k) => n + k);
      const read = await Promise.all(nums.map(k => d.getPage(k).then(p => p.getViewport({ scale: 1 })).catch(() => null)));
      if (disposed) return;
      if (read.some(v => v && (v.width !== w || v.height !== h))) {
        setSizes(prev => {
          const next = prev.slice();
          read.forEach((v, k) => { if (v) next[nums[k] - 1] = { w: v.width, h: v.height }; });
          return next;
        });
      }
    }
  };

  // Opened once its bytes are here.
  createEffect(on(() => att()?.blobUrl, (url) => {
    if (!url || opening) return;
    const file = props.store.blobOf(props.card);
    if (!file) return;
    opening = true;
    void open(file);
  }));

  // --- Drawing the pages near the screen ------------------------------------
  let frame = 0;
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; draw(); });
  };

  const draw = () => {
    const d = doc();
    if (!d || !drawPage || disposed) return;
    const pageTop = tops();
    const h = heights();
    const sz = sizes();
    const s = scale();
    const top = stage.scrollTop;
    const view = stage.clientHeight;
    for (let i = 0; i < pageTop.length; i++) {
      const canvas = canvases[i];
      if (!canvas) continue;
      const had = drawn.get(i);
      const near = pageTop[i] + h[i] >= top - view && pageTop[i] <= top + 2 * view;
      if (near) {
        const width = Math.round(sz[i].w * s);
        if (had && had.width === width) continue;
        had?.task?.cancel();
        const entry: { width: number; task: RenderTask | null } = { width, task: null };
        drawn.set(i, entry);
        void d.getPage(i + 1)
          .then((page) => {
            if (disposed || drawn.get(i) !== entry) return;
            entry.task = drawPage!(page, canvas, width);
            return entry.task.promise.then(() => {
              entry.task = null;
              // The PDF has been seen once its first page shows (a flagged
              // file's Keep waits for that, attachmentTrust).
              if (i === 0) props.store.markSeen(props.card);
            });
          })
          .catch(() => { /* cancelled for a newer draw, or the page will not draw */ });
      } else if (had && !(pageTop[i] + h[i] >= top - 3 * view && pageTop[i] <= top + 4 * view)) {
        // Far from the screen: let its pixels go.
        had.task?.cancel();
        drawn.delete(i);
        canvas.width = 0;
        canvas.height = 0;
      }
    }
  };

  createEffect(on([doc, scale, sizes] as const, () => schedule()));

  const onScroll = () => {
    setCurrent(currentPage(tops(), stage.scrollTop, stage.clientHeight, stage.scrollHeight));
    schedule();
  };

  // --- Zoom -------------------------------------------------------------------
  /** Zoom to `next`, keeping the point (`x`, `y` from the stage's corner) still. */
  const zoomTo = (next: number, x: number, y: number) => {
    const z = clampZoom(next);
    const factor = z / zoom();
    if (Math.abs(factor - 1) < 0.001) return;
    const left = stage.scrollLeft;
    const top = stage.scrollTop;
    setZoom(z);
    stage.scrollLeft = zoomScroll(left, x, factor);
    stage.scrollTop = zoomScroll(top, y, factor);
    onScroll();
  };

  // A trackpad pinch arrives as a wheel with ctrlKey; plain scrolling is the page's own.
  const onWheel = (e: WheelEvent) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    const r = stage.getBoundingClientRect();
    zoomTo(zoom() * Math.exp(-e.deltaY / 100), e.clientX - r.left, e.clientY - r.top);
  };

  // A pinch: the column scales as the fingers move, and the pages are drawn
  // again at the new size when they lift. One finger scrolls (touch-action).
  const pointers = new Map<number, { x: number; y: number }>();
  let pinch: { d: number; x: number; y: number; factor: number } | null = null;
  let tapStart: { x: number; y: number } | null = null;
  let lastTap = { t: 0, x: 0, y: 0 };

  const onPointerDown = (e: PointerEvent) => {
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2 && column) {
      const [a, b] = [...pointers.values()];
      const r = stage.getBoundingClientRect();
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top, factor: 1 };
      column.style.transformOrigin = `${pinch.x + stage.scrollLeft}px ${pinch.y + stage.scrollTop}px`;
      tapStart = null;
    } else if (pointers.size === 1) {
      tapStart = { x: e.clientX, y: e.clientY };
    }
  };

  const onPointerMove = (e: PointerEvent) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pointers.size >= 2 && column) {
      const [a, b] = [...pointers.values()];
      pinch.factor = clampZoom(zoom() * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d) / zoom();
      column.style.transform = `scale(${pinch.factor})`;
    }
  };

  const onPointerEnd = (e: PointerEvent) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (pinch) {
      if (pointers.size < 2) {
        const p = pinch;
        pinch = null;
        if (column) column.style.transform = '';
        zoomTo(zoom() * p.factor, p.x, p.y);
      }
      return;
    }
    const start = tapStart;
    tapStart = null;
    if (e.type !== 'pointerup' || !start || Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) return;
    // A tap; two in quick succession at about the same place zoom in or out.
    const now = Date.now();
    if (now - lastTap.t < 300 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30) {
      lastTap = { t: 0, x: 0, y: 0 };
      const r = stage.getBoundingClientRect();
      zoomTo(zoom() > 1 ? 1 : DOUBLE_TAP_ZOOM, e.clientX - r.left, e.clientY - r.top);
    } else {
      lastTap = { t: now, x: e.clientX, y: e.clientY };
    }
  };

  // --- Keys, back, size -------------------------------------------------------
  const onKey = (e: KeyboardEvent) => {
    // A confirm dialog over the viewer answers its own keys.
    if (document.querySelector('.confirm-overlay')) return;
    const page = stage.clientHeight * 0.9;
    const act = e.key === 'Escape' ? () => props.onClose()
      : e.key === 'ArrowDown' ? () => stage.scrollBy({ top: 60 })
      : e.key === 'ArrowUp' ? () => stage.scrollBy({ top: -60 })
      : e.key === 'PageDown' ? () => stage.scrollBy({ top: page })
      : e.key === 'PageUp' ? () => stage.scrollBy({ top: -page })
      : e.key === 'Home' ? () => { stage.scrollTop = 0; }
      : e.key === 'End' ? () => { stage.scrollTop = stage.scrollHeight; }
      : null;
    if (!act) return;
    // Captured on window before the note window's own listener: Escape closes
    // the viewer, not the note or the dialog behind it.
    e.preventDefault();
    e.stopImmediatePropagation();
    act();
  };

  const unregisterBack = registerBackHandler(() => { props.onClose(); return true; });
  let resize: ResizeObserver | null = null;
  onMount(() => {
    window.addEventListener('keydown', onKey, true);
    stage.addEventListener('wheel', onWheel, { passive: false });
    setStageWidth(stage.clientWidth);
    resize = new ResizeObserver(() => { setStageWidth(stage.clientWidth); schedule(); });
    resize.observe(stage);
    closeButton.focus();
  });
  onCleanup(() => {
    disposed = true;
    cancelAnimationFrame(frame);
    window.removeEventListener('keydown', onKey, true);
    stage.removeEventListener('wheel', onWheel);
    resize?.disconnect();
    unregisterBack();
    for (const entry of drawn.values()) entry.task?.cancel();
    drawn.clear();
    for (const c of canvases) if (c) { c.width = 0; c.height = 0; }
    void doc()?.loadingTask.destroy();
    if (returnFocus && document.contains(returnFocus)) returnFocus.focus();
  });

  const message = () => failure()
    ?? (props.store.unavailable()[props.card] ? notHereText(navigator.onLine) : t('common.loading'));

  return (
    <Portal>
      <div class="attachment-viewer pdf-viewer" role="dialog" aria-modal="true" aria-label={att()?.filename ?? 'PDF'}>
        <div class="viewer-bar">
          <button ref={closeButton} class="viewer-btn" onClick={props.onClose} aria-label={t('common.close')}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
          </button>
          <span class="viewer-title">{att()?.filename}</span>
          <Show when={doc() && !failure()}>
            <span class="viewer-count">{current() + 1} / {sizes().length}</span>
          </Show>
          <button class="viewer-btn" onClick={() => { const a = att(); if (a) void props.store.download(a); }} aria-label={t('common.download')}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
          </button>
          <Show when={!props.store.readOnly()}>
            <button class="viewer-btn" onClick={() => { const a = att(); if (a) void props.store.remove(a.id); }} aria-label={t('common.delete')}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
            </button>
          </Show>
        </div>

        <div
          ref={stage}
          class="pdf-stage"
          onScroll={onScroll}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd}
          onPointerCancel={onPointerEnd}
        >
          <Show when={doc() && !failure()} fallback={<div class="viewer-loading pdf-message">{message()}</div>}>
            <div
              ref={column}
              class="pdf-column"
              style={{ width: `${columnWidth()}px`, height: `${columnHeight()}px` }}
            >
              <Index each={sizes()}>
                {(size, i) => (
                  <div
                    class="pdf-page"
                    role="img"
                    aria-label={t('pdf.page', { n: i + 1 })}
                    style={{
                      top: `${tops()[i]}px`,
                      left: `${(columnWidth() - size().w * scale()) / 2}px`,
                      width: `${size().w * scale()}px`,
                      height: `${size().h * scale()}px`,
                    }}
                  >
                    <canvas ref={(el) => { canvases[i] = el; }} />
                  </div>
                )}
              </Index>
            </div>
          </Show>
        </div>

        <Show when={props.store.error()}>
          <div class="viewer-error" role="alert">{props.store.error()}</div>
        </Show>
      </div>
    </Portal>
  );
};

export default PdfViewer;
