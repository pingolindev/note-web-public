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
 * The note window grows out of what opened it and shrinks back into its
 * card. A new note
 * grows out of the "Take a note…" row, or on a phone the button tapped, and
 * shrinks into its new card, or back where it came from when nothing was
 * written; a note, a list or a board opens out of its card and closes back
 * into it.
 *
 * Web Animations do the moving, on the compositor (on a slow phone the
 * View Transitions API drew 5 to 7 frames in 450 ms, this about 17). The
 * window goes in the page at once, as a plain open puts it, and its
 * surface is moved and scaled from the box it grows out of to its own
 * (transform only) while a cover in its own colour fades away from over
 * its content and its backdrop fades in (index.css
 * `.note-window-moving`, `.note-window-overlay`). Closing runs the same
 * backwards and then takes the window away. Where there is no API,
 * nothing to grow out of on screen (a `/new` link, something shared into
 * the app), or motion is off (Settings, Animations; or the system asks
 * for less motion: lib/motion), the window opens and closes plainly.
 *
 * A phone keyboard must not pull the page about under the animation. In a
 * Chromium browser or app (Android) the keyboard resizes the page, so a new
 * note's first field is focused once the window has grown: the tap still
 * counts as the person's (Android raises the keyboard for a field focused
 * within a few seconds of one), measured on an Android phone. WebKit
 * (iPhone) raises it only for a field focused inside the tap, and lays it
 * over the page without resizing it: there the title is focused as the
 * window goes in the page, inside the tap (or the stand-in field holds the
 * keyboard while the window's code loads, lib/keepKeyboard holdKeyboard).
 */

import { motionAllowed } from './motion';

/** How long the window takes to grow, and to shrink back. */
export const OPEN_MS = 280;
export const CLOSE_MS = 240;
const EASING = 'cubic-bezier(0.2, 0, 0, 1)';
/** The class that gives the window its cover while it moves (index.css). */
export const MOVING = 'note-window-moving';

export interface Box { top: number; left: number; width: number; height: number }

/** Whether a box is worth growing out of: some of it on screen, and big enough to see. */
export function onScreen(box: Box | null | undefined, view: { width: number; height: number }): boolean {
  if (!box || box.width < 8 || box.height < 8) return false;
  return box.top < view.height && box.left < view.width && box.top + box.height > 0 && box.left + box.width > 0;
}

/**
 * The transform that draws a box laid out at `to` over `from` instead,
 * scaled about its centre (an element's own transform origin).
 */
export function fromTo(from: Box, to: Box): string {
  const sx = from.width / to.width;
  const sy = from.height / to.height;
  const dx = from.left + from.width / 2 - (to.left + to.width / 2);
  const dy = from.top + from.height / 2 - (to.top + to.height / 2);
  const px = (n: number) => `${Math.round(n * 10) / 10}px`;
  const k = (n: number) => String(Math.round(n * 10000) / 10000);
  return `translate(${px(dx)}, ${px(dy)}) scale(${k(sx)}, ${k(sy)})`;
}

/**
 * Whether to animate: Web Animations are here and motion is allowed (lib/motion:
 * the Animations setting is on and the system does not ask for less motion).
 */
export function mayAnimate(): boolean {
  if (typeof Element === 'undefined' || typeof Element.prototype.animate !== 'function') return false;
  return motionAllowed();
}

/** Whether Web Animations reach a pseudo-element here (the window's cover, the backdrop). */
function pseudoMoves(): boolean {
  return typeof KeyframeEffect !== 'undefined' && 'pseudoElement' in KeyframeEffect.prototype;
}

/**
 * Whether a field focused now raises a keyboard that resizes the page under
 * the animation: a touch screen in a Chromium browser or app. Chromium alone
 * has `navigator.virtualKeyboard`; WebKit lays its keyboard over the page.
 */
export function keyboardResizesPage(): boolean {
  if (typeof navigator === 'undefined' || !('virtualKeyboard' in navigator)) return false;
  return typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
}

/** An element the window may grow out of or shrink into: in the page and on screen, else none. */
export function usable(el: Element | null | undefined): HTMLElement | null {
  if (!el || !(el instanceof HTMLElement) || !el.isConnected) return null;
  return onScreen(el.getBoundingClientRect(), { width: innerWidth, height: innerHeight }) ? el : null;
}

/** The window's opening, while it runs. */
let opening: Promise<void> | null = null;

/** Wait for the window to be in the page (its code may still be loading the first time), at most `ms`. */
function appeared(windowEl: () => HTMLElement | null, ms: number): Promise<HTMLElement | null> {
  const now = windowEl();
  if (now || typeof requestAnimationFrame !== 'function') return Promise.resolve(now);
  return new Promise((resolve) => {
    const end = Date.now() + ms;
    const look = () => {
      const el = windowEl();
      if (el || Date.now() > end) resolve(el);
      else requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
}

/** Start one animation, or none where the element refuses it. */
function play(el: Element, frames: Keyframe[], options: KeyframeAnimationOptions): Animation | null {
  try {
    return el.animate(frames, options);
  } catch {
    return null;
  }
}

/**
 * Move the window: its surface by `surface`, its cover and its backdrop (the
 * overlay's `::before`, where a pseudo-element can be moved here) by theirs.
 * Resolves when all have ended, however they ended. `keep`: hold the last
 * frame until `release` is called (closing: the window must not spring back
 * before it is taken away).
 */
function move(
  windowEl: HTMLElement,
  surface: Keyframe[],
  cover: Keyframe[],
  backdrop: Keyframe[],
  ms: number,
  keep: boolean,
): { ended: Promise<void>; release: () => void } {
  const overlay = windowEl.parentElement;
  const pseudo = pseudoMoves();
  const fill: FillMode = keep ? 'forwards' : 'none';
  if (pseudo) windowEl.classList.add(MOVING);
  const all = [
    play(windowEl, surface, { duration: ms, easing: EASING, fill }),
    // The cover and the backdrop hold their last frame either way, so neither
    // shows a frame of its resting look between the end and its removal.
    pseudo ? play(windowEl, cover, { duration: ms, easing: 'linear', fill: 'forwards', pseudoElement: '::after' }) : null,
    pseudo && overlay ? play(overlay, backdrop, { duration: ms, easing: 'linear', fill: 'forwards', pseudoElement: '::before' }) : null,
  ].filter((a): a is Animation => a !== null);
  const release = () => {
    windowEl.classList.remove(MOVING);
    for (const a of all) a.cancel();
  };
  // A page in the background moves nothing: a timer makes sure the end comes.
  const ended = new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms + 400);
    const end = () => { clearTimeout(timer); resolve(); };
    Promise.all(all.map(a => a.finished)).then(end, end);
  });
  return { ended, release };
}

/**
 * Show the window (`show`), growing it out of `source`. Plain, as before, when
 * there is no source on screen or no animation here.
 */
export function openFrom(source: Element | null | undefined, show: () => void, windowEl: () => HTMLElement | null): void {
  const from = usable(source);
  if (!from || !mayAnimate()) {
    show();
    return;
  }
  const first = from.getBoundingClientRect();
  let done!: () => void;
  const run = new Promise<void>((resolve) => { done = resolve; });
  // Set before the window goes in the page: it asks (afterWindowShown, focusWhenShown) as it mounts.
  opening = run;
  const end = () => { if (opening === run) opening = null; done(); };
  show();
  void appeared(windowEl, 1500).then((el) => {
    const last = el?.getBoundingClientRect();
    if (!el || !last || !onScreen(last, { width: innerWidth, height: innerHeight })) {
      end();
      return;
    }
    const m = move(
      el,
      [{ transform: fromTo(first, last), opacity: 0 }, { opacity: 1, offset: 0.2 }, { transform: 'none', opacity: 1 }],
      [{ opacity: 1 }, { opacity: 1, offset: 0.35 }, { opacity: 0 }],
      [{ opacity: 0 }, { opacity: 1 }],
      OPEN_MS,
      false,
    );
    void m.ended.then(() => { m.release(); end(); });
  });
}

/**
 * Run `fn` once the window has grown out of what opened it (at once when it
 * opened plainly). The window's work that can wait a moment (its draft, its
 * files, its lock, its live session) waits for this: answers arriving while it
 * grew would make a slow phone's growing stutter.
 */
export function afterWindowShown(fn: () => void): void {
  const run = opening;
  if (run) run.then(fn, fn);
  else fn();
}

/** Whether someone already writes in the window: one of its fields has the focus. */
function writing(): boolean {
  const el = typeof document === 'undefined' ? null : document.activeElement;
  return !!el?.matches('.note-modal input, .note-modal textarea, .note-modal [contenteditable="true"]');
}

/**
 * Focus a new note's first field: at once, or where the keyboard would pull
 * the page about under the window's growing (a Chromium phone), once it has
 * grown. Someone who tapped into the note meanwhile keeps the focus there:
 * taking it back would put the words they are typing into the title.
 */
export function focusWhenShown(focus: () => void): void {
  const run = opening;
  if (!run || !keyboardResizesPage()) {
    focus();
    return;
  }
  const unlessWriting = () => { if (!writing()) focus(); };
  run.then(unlessWriting, unlessWriting);
}

/**
 * Whether a phone's keyboard holds part of the screen now: the page much
 * shorter than the screen. Not "a field has the focus": a tap on Done takes
 * the focus away a moment before the keyboard goes.
 */
export function keyboardIsUp(height: number, screenHeight: number): boolean {
  return screenHeight > 0 && height < screenHeight * 0.75;
}

/**
 * On a Chromium phone with its keyboard up: put it away, and wait until the
 * page is tall again and has stopped growing (no resize for 120 ms; at most
 * 900 ms). The window would otherwise change size under its shrinking, and
 * the cards behind it move.
 */
function keyboardDown(): Promise<void> {
  const screenHeight = typeof screen !== 'undefined' ? screen.height : 0;
  if (!keyboardResizesPage() || !keyboardIsUp(innerHeight, screenHeight)) return Promise.resolve();
  return new Promise((resolve) => {
    let quiet: ReturnType<typeof setTimeout> | null = null;
    const done = () => {
      clearTimeout(cap);
      if (quiet) clearTimeout(quiet);
      removeEventListener('resize', resized);
      resolve();
    };
    const resized = () => {
      if (quiet) clearTimeout(quiet);
      if (!keyboardIsUp(innerHeight, screenHeight)) quiet = setTimeout(done, 120);
    };
    const cap = setTimeout(done, 900);
    addEventListener('resize', resized);
    (document.activeElement as HTMLElement | null)?.blur?.();
  });
}

/**
 * Take the window away (`hide`), first shrinking it into what `target` finds:
 * a note's card, or a new note's source when nothing was written. With
 * nothing on screen to shrink into, the window fades where it is. The window
 * takes no input while it goes. Resolves once it has gone: work that can wait
 * (a sync) waits for it.
 */
export async function closeInto(windowEl: HTMLElement | null, hide: () => void, target: () => Element | null): Promise<void> {
  if (!windowEl || !mayAnimate()) {
    hide();
    return;
  }
  windowEl.inert = true;
  await keyboardDown();
  const last = windowEl.getBoundingClientRect();
  const into = usable(target());
  const shrink = into && onScreen(last, { width: innerWidth, height: innerHeight })
    ? fromTo(into.getBoundingClientRect(), last)
    : null;
  const m = move(
    windowEl,
    shrink
      ? [{ transform: 'none', opacity: 1 }, { opacity: 1, offset: 0.7 }, { transform: shrink, opacity: 0 }]
      : [{ transform: 'none', opacity: 1 }, { transform: 'scale(0.97)', opacity: 0 }],
    [{ opacity: 0 }, { opacity: 1, offset: 0.35 }, { opacity: 1 }],
    [{ opacity: 1 }, { opacity: 0 }],
    CLOSE_MS,
    true,
  );
  await m.ended;
  hide();
  m.release();
}
