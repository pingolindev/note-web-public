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
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CLOSE_MS, MOVING, OPEN_MS, afterWindowShown, closeInto, focusWhenShown, fromTo, keyboardIsUp, keyboardResizesPage,
  mayAnimate, onScreen, openFrom, usable,
} from './noteWindowTransition';
import { useAnimationsSetting } from './motion';

const VIEW = { width: 400, height: 800 };

describe('what the window may grow out of, or shrink into', () => {
  it('a box on screen and of some size', () => {
    expect(onScreen({ top: 10, left: 10, width: 300, height: 48 }, VIEW)).toBe(true);
    // Part on screen is enough: the top of a tall card, a row half scrolled away.
    expect(onScreen({ top: -40, left: 10, width: 300, height: 60 }, VIEW)).toBe(true);
    expect(onScreen({ top: 790, left: 10, width: 300, height: 200 }, VIEW)).toBe(true);
  });

  it('not a box off screen, hidden, or too small to see', () => {
    expect(onScreen({ top: 900, left: 10, width: 300, height: 48 }, VIEW)).toBe(false);
    expect(onScreen({ top: -100, left: 10, width: 300, height: 60 }, VIEW)).toBe(false);
    expect(onScreen({ top: 10, left: 10, width: 0, height: 0 }, VIEW)).toBe(false);
    expect(onScreen({ top: 10, left: 10, width: 4, height: 40 }, VIEW)).toBe(false);
    expect(onScreen(null, VIEW)).toBe(false);
  });
});

describe('the move from one box to the other', () => {
  it('draws the window over the box it grows out of: centre on centre, its size', () => {
    const card = { left: 20, top: 100, width: 300, height: 48 };
    const win = { left: 40, top: 40, width: 600, height: 500 };
    expect(fromTo(card, win)).toBe('translate(-170px, -166px) scale(0.5, 0.096)');
    // Scaled about its centre (340, 290) and moved, the window's box is the card's.
    const [dx, dy, sx, sy] = [-170, -166, 0.5, 0.096];
    const cx = win.left + win.width / 2 + dx;
    const cy = win.top + win.height / 2 + dy;
    expect(cx - (win.width * sx) / 2).toBeCloseTo(card.left);
    expect(cy - (win.height * sy) / 2).toBeCloseTo(card.top);
    expect(win.width * sx).toBeCloseTo(card.width);
    expect(win.height * sy).toBeCloseTo(card.height);
  });

  it('a phone\'s + button to the whole screen', () => {
    expect(fromTo({ left: 328, top: 712, width: 56, height: 56 }, { left: 0, top: 0, width: 400, height: 800 }))
      .toBe('translate(156px, 340px) scale(0.14, 0.07)');
  });
});

interface Played {
  frames: Keyframe[];
  options: KeyframeAnimationOptions;
  finished: Promise<void>;
  finish: () => void;
  cancelled: boolean;
  cancel: () => void;
}

/** An element as the page draws it, which records what it is asked to animate. */
class El {
  isConnected = true;
  inert = false;
  parentElement: El | null = null;
  played: Played[] = [];
  private classes = new Set<string>();
  classList = {
    add: (c: string) => { this.classes.add(c); },
    remove: (c: string) => { this.classes.delete(c); },
    contains: (c: string) => this.classes.has(c),
  };
  constructor(private box: { top: number; left: number; width: number; height: number }) {}
  getBoundingClientRect() { return this.box; }
  animate(frames: Keyframe[], options: KeyframeAnimationOptions) {
    let finish!: () => void;
    const finished = new Promise<void>(r => { finish = r; });
    const a: Played = { frames, options, finished, finish, cancelled: false, cancel: () => { a.cancelled = true; } };
    this.played.push(a);
    return a;
  }
}
const box = (top = 100, left = 20, width = 300, height = 48) => ({ top, left, width, height });
function element(b = box()) {
  return new El(b);
}
/** The window, in its overlay, as NoteModal renders it. */
function noteWindow(b = box(40, 40, 600, 500)) {
  const win = new El(b);
  win.parentElement = new El(box(0, 0, VIEW.width, VIEW.height));
  return win;
}
const html = (el: El) => el as unknown as HTMLElement;

/** A page with Web Animations or without, motion welcome or not, a phone or not. */
function page({ api = true, pseudo = true, reduced = false, coarse = false, chromium = false, height = VIEW.height, screenHeight = VIEW.height } = {}) {
  const listeners: Record<string, (() => void)[]> = {};
  const g = {
    innerWidth: VIEW.width,
    innerHeight: height,
    matchMedia: (q: string) => ({ matches: (q.includes('reduce') && reduced) || (q.includes('coarse') && coarse) }),
  };
  class Elem {}
  if (api) (Elem.prototype as { animate?: unknown }).animate = () => null;
  class Effect {}
  if (pseudo) (Effect.prototype as { pseudoElement?: unknown }).pseudoElement = null;
  vi.stubGlobal('Element', Elem);
  vi.stubGlobal('HTMLElement', El);
  vi.stubGlobal('KeyframeEffect', Effect);
  vi.stubGlobal('window', g);
  vi.stubGlobal('navigator', chromium ? { virtualKeyboard: {} } : {});
  vi.stubGlobal('innerWidth', g.innerWidth);
  vi.stubGlobal('innerHeight', g.innerHeight);
  vi.stubGlobal('screen', { height: screenHeight });
  vi.stubGlobal('matchMedia', g.matchMedia);
  vi.stubGlobal('document', { activeElement: { blur: () => {}, matches: () => false } });
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => setTimeout(cb, 0));
  vi.stubGlobal('addEventListener', (type: string, fn: () => void) => { (listeners[type] ??= []).push(fn); });
  vi.stubGlobal('removeEventListener', (type: string, fn: () => void) => { listeners[type] = (listeners[type] ?? []).filter(f => f !== fn); });
  return {
    resize(h: number) {
      vi.stubGlobal('innerHeight', h);
      for (const fn of listeners.resize ?? []) fn();
    },
  };
}
const tick = () => new Promise<void>(r => setTimeout(r, 0));
/** Every animation an element and its overlay were asked for, run to their end. */
async function finishAll(...els: El[]) {
  for (const el of els) for (const a of el.played) a.finish();
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  useAnimationsSetting(() => true);
});

describe('whether to animate', () => {
  it('only with Web Animations, and never when the person asks for less motion', () => {
    page();
    expect(mayAnimate()).toBe(true);
    page({ api: false });
    expect(mayAnimate()).toBe(false);
    page({ reduced: true });
    expect(mayAnimate()).toBe(false);
  });

  it('a phone keyboard resizes the page in a Chromium browser or app, not in WebKit', () => {
    page({ coarse: true, chromium: true });
    expect(keyboardResizesPage()).toBe(true);
    page({ coarse: true });
    expect(keyboardResizesPage()).toBe(false);
    page({ chromium: true });
    expect(keyboardResizesPage()).toBe(false);
  });

  it('only an element in the page and on screen', () => {
    page();
    expect(usable(html(element()))).not.toBeNull();
    expect(usable(html(element(box(2000))))).toBeNull();
    const gone = element();
    gone.isConnected = false;
    expect(usable(html(gone))).toBeNull();
    expect(usable(null)).toBeNull();
  });
});

describe('with Animations off in Settings (lib/motion)', () => {
  it('the window opens and closes plainly, on a phone too', async () => {
    page({ coarse: true, chromium: true });
    useAnimationsSetting(() => false);
    expect(mayAnimate()).toBe(false);
    const win = noteWindow();
    let shown = 0;
    let hidden = 0;
    openFrom(html(element()), () => { shown++; afterWindowShown(() => shown++); }, () => html(win));
    // Shown, and its work started, at once: nothing to wait for.
    expect(shown).toBe(2);
    await closeInto(html(win), () => { hidden++; }, () => html(element()));
    expect(hidden).toBe(1);
    expect(win.played).toHaveLength(0);
    expect(win.inert).toBe(false);
  });
});

describe('a phone\'s keyboard', () => {
  it('is up while the page is much shorter than the screen, whatever has the focus', () => {
    // A phone: 891 px of screen, 812 px of page at rest, 486 px with the keyboard up.
    expect(keyboardIsUp(486, 891)).toBe(true);
    expect(keyboardIsUp(812, 891)).toBe(false);
    expect(keyboardIsUp(500, 0)).toBe(false);
  });
});

describe('opening', () => {
  it('puts the window in the page at once, then moves its surface from the source to its place', async () => {
    page();
    const source = element();
    const win = noteWindow();
    let shown = false;
    openFrom(html(source), () => { shown = true; }, () => (shown ? html(win) : null));
    // In the page inside the tap, as a plain open puts it.
    expect(shown).toBe(true);
    await tick();
    const [surface, cover] = win.played;
    const [backdrop] = win.parentElement!.played;
    expect(surface.frames[0].transform).toBe(fromTo(source.getBoundingClientRect(), win.getBoundingClientRect()));
    expect(surface.frames.at(-1)!.transform).toBe('none');
    expect(surface.options.duration).toBe(OPEN_MS);
    // Transform and opacity only: the compositor moves them.
    for (const a of [...win.played, ...win.parentElement!.played]) {
      for (const f of a.frames) expect(Object.keys(f).filter(k => k !== 'offset').every(k => k === 'transform' || k === 'opacity')).toBe(true);
    }
    // The content fades in: the cover over it fades away; the backdrop fades in.
    expect(cover.options.pseudoElement).toBe('::after');
    expect([cover.frames[0].opacity, cover.frames.at(-1)!.opacity]).toEqual([1, 0]);
    expect(backdrop.options.pseudoElement).toBe('::before');
    expect([backdrop.frames[0].opacity, backdrop.frames.at(-1)!.opacity]).toEqual([0, 1]);
    expect(win.classList.contains(MOVING)).toBe(true);
    await finishAll(win, win.parentElement!);
    // At rest again: no cover, nothing held.
    expect(win.classList.contains(MOVING)).toBe(false);
    expect([...win.played, ...win.parentElement!.played].every(a => a.cancelled)).toBe(true);
  });

  it('grows a window whose code arrives a frame later', async () => {
    page();
    const win = noteWindow();
    let here = false;
    openFrom(html(element()), () => { setTimeout(() => { here = true; }, 0); }, () => (here ? html(win) : null));
    await tick();
    await tick();
    await tick();
    expect(win.played.length).toBeGreaterThan(0);
  });

  it('opens plainly with no source (a /new link, something shared into the app), none on screen, no API or less motion', async () => {
    let shown = 0;
    const win = noteWindow();
    page();
    openFrom(null, () => { shown++; }, () => html(win));
    openFrom(html(element(box(2000))), () => { shown++; }, () => html(win));
    page({ api: false });
    openFrom(html(element()), () => { shown++; }, () => html(win));
    page({ reduced: true });
    openFrom(html(element()), () => { shown++; }, () => html(win));
    await tick();
    expect(shown).toBe(4);
    expect(win.played).toHaveLength(0);
  });

  it('where a pseudo-element cannot be moved, the surface still moves, without cover or backdrop layer', async () => {
    page({ pseudo: false });
    const win = noteWindow();
    openFrom(html(element()), () => {}, () => html(win));
    await tick();
    expect(win.played).toHaveLength(1);
    expect(win.played[0].options.pseudoElement).toBeUndefined();
    expect(win.parentElement!.played).toHaveLength(0);
    expect(win.classList.contains(MOVING)).toBe(false);
  });

  it('a new note\'s first field is focused at once, or on a Chromium phone once the window has grown', async () => {
    page();
    const order: string[] = [];
    let win = noteWindow();
    openFrom(html(element()), () => { order.push('shown'); focusWhenShown(() => order.push('focus')); }, () => html(win));
    expect(order).toEqual(['shown', 'focus']);
    await tick();
    await finishAll(win, win.parentElement!);

    page({ coarse: true, chromium: true });
    order.length = 0;
    win = noteWindow();
    openFrom(html(element()), () => { order.push('shown'); focusWhenShown(() => order.push('focus')); }, () => html(win));
    await tick();
    expect(order).toEqual(['shown']);
    await finishAll(win, win.parentElement!);
    expect(order).toEqual(['shown', 'focus']);
  });

  it('a field tapped while the window grew keeps the focus: words typed there never end up in the title', async () => {
    page({ coarse: true, chromium: true });
    const focus = vi.fn();
    const grow = async (held: string | null) => {
      focus.mockClear();
      vi.stubGlobal('document', {
        activeElement: held === null ? null : { matches: (sel: string) => sel.split(', ').includes(held) },
      });
      const win = noteWindow();
      openFrom(html(element()), () => focusWhenShown(focus), () => html(win));
      await tick();
      await finishAll(win, win.parentElement!);
    };
    for (const field of ['.note-modal [contenteditable="true"]', '.note-modal input', '.note-modal textarea']) {
      await grow(field);
      expect(focus, field).not.toHaveBeenCalled();
    }
    // The button that was tapped, or nothing: the title gets the focus as before.
    await grow('button');
    expect(focus).toHaveBeenCalledTimes(1);
    await grow(null);
    expect(focus).toHaveBeenCalledTimes(1);
  });
});

describe('the window\'s work that can wait', () => {
  it('runs once the window has grown out of what opened it, or at once when it opened plainly', async () => {
    page();
    const order: string[] = [];
    const win = noteWindow();
    openFrom(html(element()), () => { order.push('shown'); afterWindowShown(() => order.push('draft, files, lock, live session')); }, () => html(win));
    await tick();
    expect(order).toEqual(['shown']);
    await finishAll(win, win.parentElement!);
    expect(order).toEqual(['shown', 'draft, files, lock, live session']);
    page({ api: false });
    order.length = 0;
    openFrom(html(element()), () => { order.push('shown'); afterWindowShown(() => order.push('at once')); }, () => html(win));
    expect(order).toEqual(['shown', 'at once']);
  });

  it('runs even when the page moves nothing (in the background)', async () => {
    vi.useFakeTimers();
    page();
    const ran: string[] = [];
    const win = noteWindow();
    openFrom(html(element()), () => { afterWindowShown(() => ran.push('started')); }, () => html(win));
    await vi.advanceTimersByTimeAsync(OPEN_MS + 500);
    expect(ran).toEqual(['started']);
  });

  it('the note window starts it under its own owner, and not once it has closed', () => {
    const modal = readFileSync(join(__dirname, '..', 'components/NoteModal.tsx'), 'utf8');
    expect(modal).toContain('afterWindowShown(() => { if (!gone) runWithOwner(owner, startOnceShown); });');
    const once = modal.slice(modal.indexOf('const startOnceShown = () => {'), modal.indexOf('\n  };', modal.indexOf('const startOnceShown = () => {')));
    for (const work of ['getDraft(noteId)', 'listNoteAttachments(noteId)', 'startLockTimers();', 'setShown(true);']) {
      expect(once, work).toContain(work);
    }
  });

  it('the note window joins its live session once: opened in one place, once the window has grown', () => {
    const modal = readFileSync(join(__dirname, '..', 'components/NoteModal.tsx'), 'utf8');
    // Opened a second time after the window had grown, it would stay in the note's room twice, the
    // first session never closed: everyone would see someone else editing, even once the note was
    // closed.
    expect(modal).toContain('if (!shown() || isChecklist() || collabSession || !canHaveCollaborators()) return;\n    openCollabSession();');
    // The only other call opens it again on a new key, once the old session is closed.
    expect(modal).toMatch(/collabSession\?\.destroy\(\);\s*collabSession = null;\s*openCollabSession\(\);/);
    expect(modal.split('\n').filter(line => line.trim() === 'openCollabSession();')).toHaveLength(2);
  });
});

describe('closing', () => {
  it('shrinks the window into its target, then takes it away; it takes no input meanwhile', async () => {
    page();
    const win = noteWindow();
    const card = element();
    let hidden = false;
    let gone = false;
    const closing = closeInto(html(win), () => { hidden = true; }, () => html(card)).then(() => { gone = true; });
    expect(win.inert).toBe(true);
    await tick();
    const [surface, cover] = win.played;
    expect(surface.frames[0].transform).toBe('none');
    expect(surface.frames.at(-1)!.transform).toBe(fromTo(card.getBoundingClientRect(), win.getBoundingClientRect()));
    expect(surface.options.duration).toBe(CLOSE_MS);
    // Held at its last frame until it is taken away: it never springs back.
    expect(surface.options.fill).toBe('forwards');
    // The content fades out under the cover first.
    expect([cover.frames[0].opacity, cover.frames.at(-1)!.opacity]).toEqual([0, 1]);
    expect(hidden).toBe(false);
    await finishAll(win, win.parentElement!);
    await closing;
    // It resolves once the window has gone, shrinking included (a sync waits for it).
    expect(hidden).toBe(true);
    expect(gone).toBe(true);
    expect(win.classList.contains(MOVING)).toBe(false);
  });

  it('with nothing on screen to shrink into, the window fades where it is', async () => {
    page();
    const win = noteWindow();
    let hidden = false;
    const closing = closeInto(html(win), () => { hidden = true; }, () => html(element(box(3000))));
    await tick();
    expect(win.played[0].frames.at(-1)).toMatchObject({ transform: 'scale(0.97)', opacity: 0 });
    await finishAll(win, win.parentElement!);
    await closing;
    expect(hidden).toBe(true);
  });

  it('is taken away even when the page moves nothing (in the background)', async () => {
    vi.useFakeTimers();
    page();
    let hidden = false;
    const closing = closeInto(html(noteWindow()), () => { hidden = true; }, () => html(element()));
    await vi.advanceTimersByTimeAsync(CLOSE_MS + 500);
    await closing;
    expect(hidden).toBe(true);
  });

  it('closes plainly with no API or motion turned down', async () => {
    let hidden = 0;
    const win = noteWindow();
    page({ reduced: true });
    await closeInto(html(win), () => { hidden++; }, () => html(element()));
    page({ api: false });
    await closeInto(html(win), () => { hidden++; }, () => html(element()));
    expect(hidden).toBe(2);
    expect(win.played).toHaveLength(0);
    expect(win.inert).toBe(false);
  });

  it('on a Chromium phone, waits for the keyboard to go before it shrinks (Done takes the focus first)', async () => {
    vi.useFakeTimers();
    // A phone: 891 px of screen, 486 px of page with the keyboard up.
    const p = page({ coarse: true, chromium: true, height: 486, screenHeight: 891 });
    const win = noteWindow();
    const closing = closeInto(html(win), () => {}, () => html(element()));
    await vi.advanceTimersByTimeAsync(50);
    expect(win.played).toHaveLength(0);
    p.resize(600); // still going
    await vi.advanceTimersByTimeAsync(150);
    expect(win.played).toHaveLength(0);
    p.resize(812); // gone: tall again, and quiet for 120 ms
    await vi.advanceTimersByTimeAsync(119);
    expect(win.played).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(2);
    expect(win.played.length).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(CLOSE_MS + 500);
    await closing;
  });
});

describe('where the page asks for it', () => {
  const read = (f: string) => readFileSync(join(__dirname, '..', f), 'utf8');
  const composer = read('components/NoteComposer.tsx');
  const view = read('pages/NotesView.tsx');

  it('the row\'s own taps grow out of the row; a phone\'s buttons out of the button tapped', () => {
    expect(composer).toContain("const expandText = (source?: Element) => props.onNew({ mode: 'text' }, source ?? row);");
    expect(composer).toContain('<div class="composer" ref={row}>');
    expect(view.match(/composerApi\(\)\?\.expand(Text|List|Board)\(e\.currentTarget\)/g)).toHaveLength(6);
  });

  it('a /new link, something shared into the app, and a crashed draft open plainly: no source', () => {
    expect(composer).toContain('const openWith = async (init: { mode?: Mode; title?: string; body?: string; shared?: string }) => props.onNew(init);');
    expect(composer).toContain('if (props.initial) { props.onNew(props.initial); return; }');
    expect(composer).toMatch(/void removeDraft\(COMPOSER_DRAFT_ID\);\s*props\.onNew\(\{[^}]*\}\);/);
  });

  it('a note opens out of its card and closes back into it; a new one into its card, else where it came from', () => {
    expect(view).toContain('openFrom(noteCard(note.id), () => setEditingNote(note), noteWindow);');
    expect(view).toContain('shrunk = closeInto(noteWindow(), hide, () => noteCard(closing.id) ?? from);');
    // What can wait (a sync) waits until the window has gone.
    expect(view).toContain('void shrunk.then(() => notesStore.sync())');
    // Opened by a link, it closes plainly (the shell may take over).
    expect(view).toContain('if (params.id || !closing) hide();');
  });

  it('while it shrinks, a second Done, Escape or Back does nothing more, and a note opened meanwhile stays open', () => {
    expect(view).toContain('if (shrinking) return;');
    expect(view).toContain('if (editingNote() !== closing) return;');
  });

  it('the backdrop, and on a touch screen the window, keep layers of their own: nothing is drawn again as they move', () => {
    const modal = read('components/NoteModal.tsx');
    const css = read('index.css');
    expect(modal).toContain('class="note-modal-overlay note-window-overlay"');
    const rule = (sel: string) => css.slice(css.indexOf(`${sel} {`), css.indexOf('}', css.indexOf(`${sel} {`)));
    expect(rule('.note-modal-overlay.note-window-overlay')).toContain('background: transparent;');
    expect(rule('.note-modal-overlay.note-window-overlay::before')).toContain('background: rgba(0, 0, 0, 0.4);');
    expect(rule('.note-modal-overlay.note-window-overlay::before')).toContain('will-change: opacity;');
    expect(css).toMatch(/@media \(pointer: coarse\) \{\s*\.note-modal \{\s*will-change: opacity;/);
    // Only opacity: will-change on transform would make the window hold the fixed-position things inside it.
    expect(css).not.toMatch(/\.note-modal[^{]*\{[^}]*will-change:[^;}]*transform/);
  });

  it('the keyboard: a stand-in holds it while the window\'s code loads, never on a Chromium phone that animates', () => {
    expect(view).toContain('const hold = animate && keyboardResizesPage() ? false : !editorLoaded;');
  });
});
