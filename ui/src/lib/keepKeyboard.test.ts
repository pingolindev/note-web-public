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
import { readFileSync } from 'fs';
import { join } from 'path';
import { keepKeyboardOnTouch, typingHasFocus } from './keepKeyboard';

/**
 * Opening a dialog such as share or "Remind me" while the keyboard is
 * open doesn't close the keyboard.
 */
function down(pointerType: string, target: unknown) {
  let prevented = false;
  keepKeyboardOnTouch({ pointerType, target, preventDefault: () => { prevented = true; } } as never);
  return prevented;
}
const button = { closest: () => null };
const field = { closest: (sel: string) => (sel.includes('input') ? {} : null) };

describe('keepKeyboardOnTouch', () => {
  it('a touch or a pen on a button keeps the focus where it is', () => {
    expect(down('touch', button)).toBe(true);
    expect(down('pen', button)).toBe(true);
  });
  it('a mouse focuses what it clicks, as before', () => {
    expect(down('mouse', button)).toBe(false);
  });
  it('a text field still takes the focus when tapped', () => {
    expect(down('touch', field)).toBe(false);
  });
});

describe('typingHasFocus', () => {
  const doc = (activeElement: unknown) => ({ activeElement }) as never;
  it('the editor, a textarea or a text input', () => {
    expect(typingHasFocus(doc({ isContentEditable: true, tagName: 'DIV' }))).toBe(true);
    expect(typingHasFocus(doc({ isContentEditable: false, tagName: 'TEXTAREA' }))).toBe(true);
    expect(typingHasFocus(doc({ isContentEditable: false, tagName: 'INPUT', type: 'email' }))).toBe(true);
  });
  it('not a button, a checkbox or nothing', () => {
    expect(typingHasFocus(doc({ isContentEditable: false, tagName: 'BUTTON' }))).toBe(false);
    expect(typingHasFocus(doc({ isContentEditable: false, tagName: 'INPUT', type: 'checkbox' }))).toBe(false);
    expect(typingHasFocus(doc(null))).toBe(false);
  });
});

describe('where the guard sits', () => {
  const SRC = new URL('..', import.meta.url).pathname;
  const read = (f: string) => readFileSync(join(SRC, f), 'utf8');
  it('on the note window\'s action row, tool row and share panel, and on the reminder picker', () => {
    const modal = read('components/NoteModal.tsx');
    expect(modal).toMatch(/<div class="note-modal-actions" onPointerDown=\{keepKeyboardOnTouch\}>/);
    expect(modal).toMatch(/<div class="note-modal-tools" onPointerDown=\{keepKeyboardOnTouch\}>/);
    expect(modal).toMatch(/<div class="share-panel-host" onPointerDown=\{keepKeyboardOnTouch\}>\s*<SharePanel /);
    expect(read('components/ReminderPicker.tsx')).toMatch(/<div class="reminder-picker"[^\n]*onPointerDown=\{keepKeyboardOnTouch\}>/);
  });
  it('the tool dialog does not take the focus from someone typing', () => {
    expect(read('components/NoteToolDialog.tsx')).toMatch(/if \(!props\.focusTitle && !typingHasFocus\(\)\) queueMicrotask\(\(\) => el\.focus\(\)\)/);
    // A long dialog (a board's card) opens at its title instead, never while someone is typing either.
    expect(read('components/NoteToolDialog.tsx')).toMatch(/if \(props\.focusTitle && !typingHasFocus\(\)\) queueMicrotask\(\(\) => el\.focus\(\{ preventScroll: true \}\)\)/);
  });
  it('the wrapper around the share panel draws no box', () => {
    expect(read('index.css')).toMatch(/\.share-panel-host \{\s*display: contents;\s*\}/);
  });
});
