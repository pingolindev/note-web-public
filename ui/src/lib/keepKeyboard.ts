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
 * Opening Remind, Share or a note tool while typing must not close the
 * phone's keyboard.
 *
 * A tap on a button focuses it, the editor loses focus, and Android takes the
 * keyboard down: the person was mid-sentence, and has to tap back into the note
 * to bring it back after every reminder. `.format-toolbar` and the mode button
 * already keep focus this way.
 *
 * Touch only. A mouse still focuses what it clicks, so desktop focus order and
 * keyboard use of these dialogs stay as they were, and a dialog opened by mouse
 * does not leave typing going into the note behind it.
 */

/** Text fields keep their own focus behaviour: tapping one must focus it. */
const FIELD = 'input, textarea, select, [contenteditable="true"], [contenteditable=""]';

/** pointerdown handler: a touch here leaves the focus where it is. */
export function keepKeyboardOnTouch(e: PointerEvent): void {
  if (e.pointerType === 'mouse') return;
  const target = e.target as Element | null;
  if (target?.closest?.(FIELD)) return;
  e.preventDefault();
}

const NOT_TEXT = new Set(['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit']);

/** True when a text field or the editor has the focus, so a keyboard may be up. */
export function typingHasFocus(doc: Document = document): boolean {
  const el = doc.activeElement as HTMLElement | null;
  if (!el) return false;
  if (el.isContentEditable) return true;
  if (el.tagName === 'TEXTAREA') return true;
  return el.tagName === 'INPUT' && !NOT_TEXT.has((el as HTMLInputElement).type);
}

/**
 * Hold the phone's keyboard for a text field that is not on the page yet.
 *
 * iOS (Safari and the app's WKWebView) and Android open the keyboard for a
 * field focused inside the user's tap, never for one focused afterwards. A new
 * note's title is focused as its window mounts, which is inside the tap once
 * the window's code is loaded; on an open before that, the code arrives later
 * and the title would get the cursor without the keyboard. So inside the tap
 * a stand-in field takes the focus, which opens the keyboard, and when the
 * title takes the focus the keyboard stays and the stand-in goes. It also goes
 * when anything else takes the focus, or after `ms`.
 */
export function holdKeyboard(doc: Document = document, ms = 8000): void {
  const stand = doc.createElement('input');
  stand.type = 'text';
  stand.tabIndex = -1;
  stand.setAttribute('aria-hidden', 'true');
  stand.className = 'keyboard-hold';
  const done = () => {
    clearTimeout(timer);
    doc.removeEventListener('focusin', moved, true);
    stand.remove();
  };
  const moved = (e: Event) => { if (e.target !== stand) done(); };
  const timer = setTimeout(done, ms);
  doc.addEventListener('focusin', moved, true);
  doc.body.appendChild(stand);
  stand.focus({ preventScroll: true });
}
