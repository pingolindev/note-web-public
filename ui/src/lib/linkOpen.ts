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
 * A tap or a click on a link in the note window opens it, outside the note.
 *
 * A link in a note is a hyperlink in Preview and Hybrid. The
 * editor draws a link as text (markdownDecorations' link
 * mark: a span carrying the address it opens), never as a
 * live <a>: inside the editable text an anchor fights the
 * caret, and on a phone a long press on one opens the
 * browser's link menu instead of selecting words. So the
 * opening is done here.
 *
 * What a tap does (the same in both modes)
 *   A plain click or tap on a drawn link opens it, and does nothing else:
 *   no caret, no keyboard, no line turned to its markdown. That is how
 *   Obsidian's live preview behaves, which Hybrid follows, and how Apple
 *   Notes and Notion treat a link in text being edited. Ctrl/Cmd-click
 *   opens it too, for people used to editors where only that does. To edit
 *   a link in Hybrid, put the caret elsewhere on its line (a tap beside
 *   the link, or the arrow keys) and the line shows its markdown, where
 *   the link is text. In Preview the caret goes beside it the same way,
 *   and a long press or a drag still selects. Shift-click and Alt-click
 *   are left to the editor (extend the selection, place the caret).
 *
 * Where it opens
 *   Through a fresh `<a target="_blank" rel="noopener noreferrer">` outside the
 *   editor, clicked inside the person's own tap: a new tab in a browser,
 *   cut off from the note's page. The phone apps take that same navigation
 *   to the system browser (Android ShellNavigation, the iOS shell's
 *   decidePolicyFor and createWebViewWith): their web view never loads
 *   another site's page beside the notes.
 */
import type { Extension } from '@codemirror/state';
import { EditorView, ViewPlugin } from '@codemirror/view';
import { LINK_ATTRIBUTE, linkHref } from './noteLinks';

/** Longer than this, a press is a long press: it selects, it does not open. */
export const LONG_PRESS_MS = 500;

/** A press that travels further than this is a drag or a scroll. */
const TAP_SLOP_PX = 10;

/**
 * Open `href` outside the note, if it is an address a note may open
 * (noteLinks.linkHref). Must run inside the person's own click or tap, or
 * a browser takes it for a pop-up and blocks it.
 */
export function openLink(href: string): boolean {
  const safe = linkHref(href);
  if (!safe) return false;
  const a = document.createElement('a');
  a.href = safe;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  // Outside the editor's text: a link inside editable text is not followed.
  a.hidden = true;
  document.body.appendChild(a);
  try {
    a.click();
  } finally {
    a.remove();
  }
  return true;
}

/** A link the editor drew (markdownDecorations' link mark). */
const DRAWN_LINK = `.cm-md-link[${LINK_ATTRIBUTE}]`;

/**
 * What the link `target` is in opens: the nearest `selector` inside `root`,
 * its `attribute` read by the same rule that drew it (noteLinks.linkHref), or
 * null.
 */
export function linkAddressAt(
  target: EventTarget | null, root: Element, selector = DRAWN_LINK, attribute = LINK_ATTRIBUTE,
): string | null {
  const node = target as Node | null;
  const element = node && node.nodeType === 1 ? (node as Element) : node?.parentElement ?? null;
  const link = element?.closest(selector);
  if (!link || !root.contains(link)) return null;
  const href = link.getAttribute(attribute);
  return href ? linkHref(href) : null;
}

interface Press {
  href: string;
  x: number;
  y: number;
  at: number;
}

/**
 * Whether a finger that went down as `press` and lifted at (`x`, `y`) at `now`
 * made a tap: quick, and it stayed where it was. A long press selects words;
 * a press that moved scrolled.
 */
export function isTap(press: { x: number; y: number; at: number }, x: number, y: number, now: number): boolean {
  return now - press.at <= LONG_PRESS_MS && Math.hypot(x - press.x, y - press.y) <= TAP_SLOP_PX;
}

/**
 * The editor's side: a click or a tap on a link it drew opens the link
 * instead of putting the caret there. In Markdown mode nothing is drawn, and
 * on a line Hybrid shows as markdown a link is plain text, so neither has
 * anything here to open.
 */
export const linkClicks: Extension = ViewPlugin.fromClass(
  class {
    /** A mouse press that started on a link, opened by its click. */
    mouse: Press | null = null;
    /** A finger on a link, opened at its lift if it stayed a tap. */
    touch: Press | null = null;
    /** When a finger last touched the editor: the mouse events a phone makes after a tap are not a mouse. */
    lastTouch = 0;
  },
  {
    eventObservers: {
      touchstart(e: TouchEvent, view: EditorView) {
        this.lastTouch = Date.now();
        const finger = e.touches.length === 1 ? e.touches[0] : null;
        const href = finger ? linkAddressAt(e.target, view.contentDOM) : null;
        this.touch = finger && href ? { href, x: finger.clientX, y: finger.clientY, at: Date.now() } : null;
      },
      touchmove(e: TouchEvent) {
        const finger = e.touches[0];
        if (this.touch && (!finger || e.touches.length > 1
          || Math.hypot(finger.clientX - this.touch.x, finger.clientY - this.touch.y) > TAP_SLOP_PX)) {
          this.touch = null;
        }
      },
      touchcancel() {
        this.touch = null;
      },
      // A long press on a phone ends in a context menu or a selection.
      contextmenu() {
        this.touch = null;
        this.mouse = null;
      },
    },
    eventHandlers: {
      // A lift that kept the tap opens the link. Handled (so cancelled), the
      // browser places no caret, raises no keyboard and sends no click: iOS
      // sends none for a tap in editable text anyway.
      touchend(e: TouchEvent) {
        const press = this.touch;
        this.touch = null;
        if (!press || e.touches.length || !e.cancelable) return false;
        const finger = e.changedTouches[0];
        if (!finger || !isTap(press, finger.clientX, finger.clientY, Date.now())) return false;
        return openLink(press.href);
      },
      // Taken from the editor, so the caret stays where it was and Hybrid
      // does not turn the line to its markdown under the pointer.
      mousedown(e: MouseEvent, view: EditorView) {
        this.mouse = null;
        if (e.button !== 0 || e.shiftKey || e.altKey) return false;
        if (Date.now() - this.lastTouch < 2000) return false;
        const href = linkAddressAt(e.target, view.contentDOM);
        if (!href) return false;
        this.mouse = { href, x: e.clientX, y: e.clientY, at: Date.now() };
        return true;
      },
      click(e: MouseEvent, view: EditorView) {
        const press = this.mouse;
        this.mouse = null;
        if (!press || e.button !== 0) return false;
        if (linkAddressAt(e.target, view.contentDOM) !== press.href) return false;
        if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > TAP_SLOP_PX) return false;
        // The second click of a double click: the first one opened it.
        if (e.detail > 1) return true;
        return openLink(press.href);
      },
    },
  },
);
