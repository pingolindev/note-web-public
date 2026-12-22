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

import { Component, createEffect, createSignal, on, onCleanup, onMount, Show } from 'solid-js';
import { Portal } from 'solid-js/web';
import type { AttachmentStore, ShownAttachment } from '../lib/attachmentStore';
import { clampPan, isVideo, notHereText, swipeStep, TAP_ZOOM_SCALE, zoomAt } from '../lib/attachmentMedia';
import { registerBackHandler } from '../lib/backHandlers';
import { t } from '../lib/i18n';

interface Props {
  store: AttachmentStore;
  /** What can be stepped through: the strip's images and videos. */
  media: () => ShownAttachment[];
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
}

/**
 * A note's images and videos,
 * full screen, one at a time.
 *
 * Swipe or the arrow keys step through them. Pinch, or double-tap, zooms an
 * image, and a zoomed image pans under one finger. Escape, the close button
 * and Android's back close it. Mounted on <body>, above the note window
 * (z-index 400) and below a confirm dialog (1000), so Delete's question shows
 * over it.
 */
const AttachmentViewer: Component<Props> = (props) => {
  const item = () => props.media()[props.index];
  const count = () => props.media().length;
  const [scale, setScale] = createSignal(1);
  const [tx, setTx] = createSignal(0);
  const [ty, setTy] = createSignal(0);
  let stage!: HTMLDivElement;
  let closeButton!: HTMLButtonElement;
  const returnFocus = document.activeElement as HTMLElement | null;

  const resetZoom = () => { setScale(1); setTx(0); setTy(0); };
  const step = (by: number) => {
    const n = count();
    if (n < 2) return;
    props.onIndex((props.index + by + n) % n);
  };

  // A video, or an image too big to load with the note, loads when shown.
  createEffect(on(item, (att) => {
    resetZoom();
    if (att && !att.blobUrl) void props.store.load(att);
  }));

  // The list shrank (a delete): stay in range, and close when nothing is left.
  createEffect(() => {
    const n = count();
    if (n === 0) props.onClose();
    else if (props.index >= n) props.onIndex(n - 1);
  });

  const onKey = (e: KeyboardEvent) => {
    // A confirm dialog over the viewer answers its own keys.
    if (document.querySelector('.confirm-overlay')) return;
    const act = e.key === 'Escape' ? props.onClose
      : e.key === 'ArrowRight' ? () => step(1)
      : e.key === 'ArrowLeft' ? () => step(-1)
      : null;
    if (!act) return;
    // Captured on window before the note window's own document listener, so
    // Escape closes the viewer and not the note behind it.
    e.preventDefault();
    e.stopImmediatePropagation();
    act();
  };

  const unregisterBack = registerBackHandler(() => { props.onClose(); return true; });
  onMount(() => {
    window.addEventListener('keydown', onKey, true);
    closeButton.focus();
  });
  onCleanup(() => {
    window.removeEventListener('keydown', onKey, true);
    unregisterBack();
    if (returnFocus && document.contains(returnFocus)) returnFocus.focus();
  });

  // --- Gestures on an image ------------------------------------------------
  const pointers = new Map<number, { x: number; y: number }>();
  let pinch: { d: number; scale: number; tx: number; ty: number; cx: number; cy: number } | null = null;
  let drag: { x: number; y: number; tx: number; ty: number } | null = null;
  let lastTap = { t: 0, x: 0, y: 0 };

  /** A screen point relative to the stage's centre, and the stage's size. */
  const fromCentre = (x: number, y: number) => {
    const r = stage.getBoundingClientRect();
    return { x: x - (r.left + r.width / 2), y: y - (r.top + r.height / 2), w: r.width, h: r.height };
  };
  const apply = (s: number, x: number, y: number) => {
    const r = stage.getBoundingClientRect();
    const p = clampPan(x, y, s, r.width, r.height);
    setScale(s);
    setTx(p.tx);
    setTy(p.ty);
  };

  const onPointerDown = (e: PointerEvent) => {
    const att = item();
    if (!att || isVideo(att.contentType)) return; // a video's own controls take its touches
    // The prev/next buttons sit in the stage: capturing their press would end
    // it on the stage, and their click would never fire.
    if ((e.target as HTMLElement).closest('.viewer-nav')) return;
    stage.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const c = fromCentre((a.x + b.x) / 2, (a.y + b.y) / 2);
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, scale: scale(), tx: tx(), ty: ty(), cx: c.x, cy: c.y };
      drag = null;
    } else if (pointers.size === 1) {
      drag = { x: e.clientX, y: e.clientY, tx: tx(), ty: ty() };
    }
  };

  const onPointerMove = (e: PointerEvent) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const z = zoomAt(pinch.scale, pinch.tx, pinch.ty, pinch.scale * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d, pinch.cx, pinch.cy);
      apply(z.scale, z.tx, z.ty);
    } else if (drag && scale() > 1) {
      apply(scale(), drag.tx + (e.clientX - drag.x), drag.ty + (e.clientY - drag.y));
    }
  };

  const onPointerUp = (e: PointerEvent) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (pinch) {
      if (pointers.size < 2) pinch = null;
      if (scale() <= 1.01) resetZoom();
      return;
    }
    if (!drag) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    drag = null;
    if (scale() === 1) {
      const s = swipeStep(dx, dy);
      if (s !== 0) { step(s); return; }
    }
    if (Math.hypot(dx, dy) < 10) {
      // A tap; two in quick succession at about the same place zoom in or out.
      const now = Date.now();
      if (now - lastTap.t < 300 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30) {
        lastTap = { t: 0, x: 0, y: 0 };
        if (scale() > 1) resetZoom();
        else {
          const c = fromCentre(e.clientX, e.clientY);
          const z = zoomAt(1, 0, 0, TAP_ZOOM_SCALE, c.x, c.y);
          apply(z.scale, z.tx, z.ty);
        }
      } else {
        lastTap = { t: now, x: e.clientX, y: e.clientY };
      }
    }
  };

  // A trackpad pinch arrives as a wheel with ctrlKey; plain scrolling is left alone.
  const onWheel = (e: WheelEvent) => {
    const att = item();
    if (!e.ctrlKey || !att || isVideo(att.contentType)) return;
    e.preventDefault();
    const c = fromCentre(e.clientX, e.clientY);
    const z = zoomAt(scale(), tx(), ty(), scale() * Math.exp(-e.deltaY / 100), c.x, c.y);
    if (z.scale <= 1.01) resetZoom();
    else apply(z.scale, z.tx, z.ty);
  };

  const remove = async () => {
    const att = item();
    if (att) await props.store.remove(att.id);
  };

  return (
    <Portal>
      <div class="attachment-viewer" role="dialog" aria-modal="true" aria-label={item()?.filename ?? t('attachments.attachment')}>
        <div class="viewer-bar">
          <button ref={closeButton} class="viewer-btn" onClick={props.onClose} aria-label={t('common.close')}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
          </button>
          <span class="viewer-title">{item()?.filename}</span>
          <Show when={count() > 1}>
            <span class="viewer-count">{props.index + 1} / {count()}</span>
          </Show>
          <button class="viewer-btn" onClick={() => { const a = item(); if (a) void props.store.download(a); }} aria-label={t('common.download')}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
          </button>
          <Show when={!props.store.readOnly()}>
            <button class="viewer-btn" onClick={() => void remove()} aria-label={t('common.delete')}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
            </button>
          </Show>
        </div>

        <div
          ref={stage}
          class="viewer-stage"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onWheel={onWheel}
        >
          <Show
            when={item()?.blobUrl}
            fallback={
              <div class="viewer-loading">
                {props.store.unavailable()[item()?.card ?? ''] ? notHereText(navigator.onLine) : t('common.loading')}
              </div>
            }
          >
            <Show
              when={isVideo(item()!.contentType)}
              fallback={
                <img
                  src={item()!.blobUrl}
                  alt={item()!.filename}
                  draggable={false}
                  style={{ transform: `translate(${tx()}px, ${ty()}px) scale(${scale()})` }}
                />
              }
            >
              <video src={item()!.blobUrl} controls autoplay playsinline />
            </Show>
          </Show>

          <Show when={count() > 1}>
            <button class="viewer-nav viewer-nav-prev" onClick={() => step(-1)} aria-label={t('attachments.previous')}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="15 18 9 12 15 6"/></svg>
            </button>
            <button class="viewer-nav viewer-nav-next" onClick={() => step(1)} aria-label={t('attachments.next')}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="9 18 15 12 9 6"/></svg>
            </button>
          </Show>
        </div>

        <Show when={props.store.error()}>
          <div class="viewer-error" role="alert">{props.store.error()}</div>
        </Show>
      </div>
    </Portal>
  );
};

export default AttachmentViewer;
