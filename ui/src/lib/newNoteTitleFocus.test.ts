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

import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { holdKeyboard } from './keepKeyboard';

/**
 * Where the cursor starts in a new note, and a phone's keyboard with it. The
 * window opens with the cursor in its title, so its first words are the title
 * (and they make the note, as the text's first words do); on a phone the
 * keyboard opens with it, which iOS and Android allow only for a field focused
 * inside the tap that opened the window.
 */
const SRC = new URL('..', import.meta.url).pathname;
const read = (f: string) => readFileSync(join(SRC, f), 'utf8');

/** A document with just what holdKeyboard touches. */
function fakeDocument() {
  const listeners = new Map<string, (e: Event) => void>();
  const appended: unknown[] = [];
  const stand = {
    type: '', tabIndex: 0, className: '', attrs: {} as Record<string, string>,
    focused: null as null | FocusOptions, removed: false,
    setAttribute(k: string, v: string) { this.attrs[k] = v; },
    focus(o?: FocusOptions) { this.focused = o ?? {}; },
    remove() { this.removed = true; },
  };
  const doc = {
    createElement: (tag: string) => { expect(tag).toBe('input'); return stand; },
    addEventListener: (type: string, fn: (e: Event) => void, capture?: boolean) => { expect(capture).toBe(true); listeners.set(type, fn); },
    removeEventListener: (type: string) => { listeners.delete(type); },
    body: { appendChild: (el: unknown) => { appended.push(el); } },
  };
  return { doc: doc as unknown as Document, stand, appended, listeners };
}

afterEach(() => { vi.useRealTimers(); });

describe('holdKeyboard', () => {
  it('focuses an unseen text field at once, without scrolling to it', () => {
    const { doc, stand, appended } = fakeDocument();
    holdKeyboard(doc);
    expect(appended).toEqual([stand]);
    expect(stand.type).toBe('text');
    expect(stand.tabIndex).toBe(-1);
    expect(stand.attrs['aria-hidden']).toBe('true');
    expect(stand.className).toBe('keyboard-hold');
    expect(stand.focused).toEqual({ preventScroll: true });
  });

  it('goes when another field takes the focus, the keyboard staying with that field', () => {
    const { doc, stand, listeners } = fakeDocument();
    holdKeyboard(doc);
    listeners.get('focusin')!({ target: stand } as unknown as Event);
    expect(stand.removed).toBe(false);
    listeners.get('focusin')!({ target: { tagName: 'INPUT' } } as unknown as Event);
    expect(stand.removed).toBe(true);
    expect(listeners.has('focusin')).toBe(false);
  });

  it('goes by itself if nothing takes the focus', () => {
    vi.useFakeTimers();
    const { doc, stand, listeners } = fakeDocument();
    holdKeyboard(doc, 8000);
    vi.advanceTimersByTime(7999);
    expect(stand.removed).toBe(false);
    vi.advanceTimersByTime(1);
    expect(stand.removed).toBe(true);
    expect(listeners.has('focusin')).toBe(false);
  });

  it('is unseen and keeps iOS from zooming', () => {
    const css = read('index.css');
    const rule = css.slice(css.indexOf('.keyboard-hold {'), css.indexOf('}', css.indexOf('.keyboard-hold {')));
    for (const decl of ['position: fixed;', 'opacity: 0;', 'font-size: 16px;', 'pointer-events: none;']) {
      expect(rule).toContain(decl);
    }
  });
});

describe('a new note opens in its title', () => {
  const modal = read('components/NoteModal.tsx');

  it('focuses the title as the window mounts, the cursor after any words it opened with', () => {
    // At once, or on a Chromium phone once the window has grown (lib/noteWindowTransition focusWhenShown).
    expect(modal).toMatch(/onMount\(\(\) => \{\s*if \(!isNew \|\| !titleField\) return;[\s\S]{0,240}?focusWhenShown\(\(\) => \{\s*if \(!titleField \|\| !titleField\.isConnected\) return;\s*titleField\.focus\(\{ preventScroll: true \}\);\s*const end = titleField\.value\.length;\s*titleField\.setSelectionRange\(end, end\);/);
    expect(modal).toMatch(/<textarea\s+ref=\{titleField\}\s+class="note-modal-title"/);
  });

  it('no longer puts a new note\'s cursor in its text or its first list item', () => {
    expect(modal).not.toMatch(/if \(isNew\) h\.focus\(\)/);
    expect(modal).not.toMatch(/if \(isNew\) h\.focusFirst\(\)/);
  });

  it('a title alone makes the note: typing in it saves, which creates a new note', () => {
    expect(modal).toContain('onInput={titleInput}');
    const input = modal.slice(modal.indexOf('const titleInput'), modal.indexOf('\n  };', modal.indexOf('const titleInput')));
    expect(input).toMatch(/setTitle\(line\);\s*fitTitle\(\);\s*scheduleSave\(\);/);
    const save = modal.slice(modal.indexOf('const scheduleSave = () => {'));
    expect(save.slice(0, save.indexOf('};'))).toMatch(/if \(!created\(\)\) \{[\s\S]*void createNow\(\);/);
  });

  it('Enter in the title goes on to the text or the first item, but not while an input method composes', () => {
    expect(modal).toContain('onKeyDown={titleKeyDown}');
    const handler = modal.slice(modal.indexOf('const titleKeyDown'), modal.indexOf('};', modal.indexOf('const titleKeyDown')));
    expect(handler).toContain("if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;");
    expect(handler).toContain('e.preventDefault();');
    expect(handler).toContain('leaveTitle();');
    const leave = modal.slice(modal.indexOf('const leaveTitle'), modal.indexOf('\n  };', modal.indexOf('const leaveTitle')));
    expect(leave).toContain('if (isChecklist()) checklistHandle?.focusFirst();');
    expect(leave).toContain('else editorHandle?.focus();');
    // Once more after the key event when the title still has the focus (the iPhone app kept it there).
    expect(leave).toMatch(/setTimeout\(\(\) => \{\s*if \(titleField && document\.activeElement === titleField\) goOn\(\);\s*\}, 0\);/);
    // A phone keyboard's Enter, as a line break: kept out, and on unless composing.
    expect(modal).toContain('onBeforeInput={titleBeforeInput}');
    const before = modal.slice(modal.indexOf('const titleBeforeInput'), modal.indexOf('};', modal.indexOf('const titleBeforeInput')));
    expect(before).toContain("e.inputType === 'insertLineBreak' || e.inputType === 'insertParagraph'");
    expect(before).toContain("(e.inputType === 'insertText' && /^[\\r\\n]+$/.test(e.data ?? ''))");
    expect(before).toContain('if (!lineBreak) return;');
    expect(before).toContain('e.preventDefault();');
    // A line break while composing (iOS's underlined suggestion) still goes on, once the composition ends;
    // the keydown of an Enter that picks a word waits (above).
    expect(before).toContain('if (e.isComposing) setTimeout(leaveTitle, 0);');
    expect(before).toContain('else leaveTitle();');
  });

  it('wraps: a one-row textarea as tall as its text, still one line of text', () => {
    expect(modal).toMatch(/<textarea\s+ref=\{titleField\}\s+class="note-modal-title"\s+rows=\{1\}/);
    // No enterkeyhint: "next" makes Android's keyboard move the focus itself (IME_ACTION_NEXT), past the
    // handlers here; the plain Enter key reaches them on every platform.
    expect(modal).not.toMatch(/class="note-modal-title"[^>]*enterkeyhint/);
    expect(modal).toContain('value={oneLine(title())}');
    const input = modal.slice(modal.indexOf('const titleInput'), modal.indexOf('\n  };', modal.indexOf('const titleInput')));
    expect(input).toContain('const line = oneLine(el.value);');
    expect(input).toContain('setTitle(line);');
    const fit = modal.slice(modal.indexOf('const fitTitle'), modal.indexOf('};', modal.indexOf('const fitTitle')));
    expect(fit).toContain("el.style.height = 'auto';");
    expect(fit).toContain('el.style.height = `${el.scrollHeight}px`;');
    const css = read('index.css');
    const rule = css.slice(css.indexOf('\n.note-modal-title {'), css.indexOf('}', css.indexOf('\n.note-modal-title {')));
    for (const decl of ['resize: none;', 'overflow: hidden;', 'overflow-wrap: anywhere;', 'line-height: 1.25;']) expect(rule).toContain(decl);
  });

  it('holds the keyboard inside the tap while the window\'s code is still loading, never on a Chromium phone that animates', () => {
    const view = read('pages/NotesView.tsx');
    const open = view.slice(view.indexOf('const openNewNote = (init: NewNoteInit, source?: Element | null) => {'));
    const body = open.slice(0, open.indexOf('\n  };'));
    // The window goes in the page inside the tap, growing or not (lib/noteWindowTransition): the title is
    // focused there, or a stand-in holds the keyboard until the code is here. A Chromium phone that animates
    // focuses the title once the window has grown (focusWhenShown), its keyboard resizing the page.
    expect(body).toContain('const hold = animate && keyboardResizesPage() ? false : !editorLoaded;');
    expect(body.indexOf('if (hold) holdKeyboard();')).toBeGreaterThan(0);
    expect(body.indexOf('if (hold) holdKeyboard();')).toBeLessThan(body.indexOf('setEditingNote('));
    expect(view).toContain("const loadEditor = () => NoteModal.preload?.()?.then(() => { editorLoaded = true; }).catch(() => {});");
  });
});
