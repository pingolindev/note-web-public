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
import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative } from 'path';
import { MOTION_ATTR, applyMotion, followSystemMotion, motionAllowed, systemReducesMotion, useAnimationsSetting } from './motion';

/** A system that asks for less motion, or not, whose setting can change while the page is open. */
function system(reduce: boolean) {
  const listeners: (() => void)[] = [];
  const state = { reduce };
  vi.stubGlobal('matchMedia', (q: string) => ({
    get matches() { return q.includes('prefers-reduced-motion') && state.reduce; },
    addEventListener: (_: string, fn: () => void) => { listeners.push(fn); },
  }));
  return { change(to: boolean) { state.reduce = to; for (const fn of listeners) fn(); } };
}
function root() {
  const attrs = new Map<string, string>();
  return {
    setAttribute: (k: string, v: string) => { attrs.set(k, v); },
    removeAttribute: (k: string) => { attrs.delete(k); },
    attr: (k: string) => attrs.get(k) ?? null,
  };
}

afterEach(() => {
  useAnimationsSetting(() => true);
  vi.unstubAllGlobals();
});

describe('whether Note may move things', () => {
  it('yes by default: the Animations setting is on, and the system asks for nothing', () => {
    system(false);
    expect(motionAllowed()).toBe(true);
  });

  it('not with the Animations setting off', () => {
    system(false);
    useAnimationsSetting(() => false);
    expect(motionAllowed()).toBe(false);
  });

  it('not when the system asks for less motion, whatever the setting says', () => {
    system(true);
    useAnimationsSetting(() => true);
    expect(systemReducesMotion()).toBe(true);
    expect(motionAllowed()).toBe(false);
  });
});

describe('the mark the stylesheet follows', () => {
  it('data-motion="off" on <html> while motion is not allowed, and none while it is', () => {
    system(false);
    const html = root();
    applyMotion(html as unknown as Element);
    expect(html.attr(MOTION_ATTR)).toBeNull();
    useAnimationsSetting(() => false);
    applyMotion(html as unknown as Element);
    expect(html.attr(MOTION_ATTR)).toBe('off');
    useAnimationsSetting(() => true);
    applyMotion(html as unknown as Element);
    expect(html.attr(MOTION_ATTR)).toBeNull();
  });

  it('follows the system as it changes, while the page is open', () => {
    const sys = system(false);
    const html = root();
    followSystemMotion(() => applyMotion(html as unknown as Element));
    sys.change(true);
    expect(html.attr(MOTION_ATTR)).toBe('off');
    sys.change(false);
    expect(html.attr(MOTION_ATTR)).toBeNull();
  });

  it('the stylesheet ends every transition and animation at once, the spinner and the upload bar aside', () => {
    const css = readFileSync(join(__dirname, '..', 'index.css'), 'utf8');
    const at = css.indexOf("html[data-motion='off'] *,");
    expect(at).toBeGreaterThan(-1);
    const block = css.slice(at, css.indexOf('}', at));
    for (const d of ['transition-duration: 0.01ms !important;', 'animation-duration: 0.01ms !important;', 'animation-iteration-count: 1 !important;', 'scroll-behavior: auto !important;']) {
      expect(block, d).toContain(d);
    }
    expect(css).toMatch(/html\[data-motion='off'\] \.loading-spinner \{\s*animation-duration: 0\.8s !important;\s*animation-iteration-count: infinite !important;/);
    expect(css).toMatch(/html\[data-motion='off'\] \.upload-progress-busy \.upload-bar \{\s*animation-duration: 1\.1s !important;\s*animation-iteration-count: infinite !important;/);
  });
});

describe('every part that moves asks', () => {
  const SRC = join(__dirname, '..');
  const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return files(p);
    return /\.(ts|tsx)$/.test(f) && !/\.test\.ts$/.test(f) ? [p] : [];
  });
  const sources = files(SRC).map((p) => ({ path: relative(SRC, p), text: readFileSync(p, 'utf8') }));

  it('nothing reads the system\'s reduced-motion setting but lib/motion', () => {
    const readers = sources.filter((f) => f.text.includes('prefers-reduced-motion') && f.path !== join('lib', 'motion.ts'));
    expect(readers.map((f) => f.path)).toEqual([]);
  });

  it('every file that animates from script asks motionAllowed', () => {
    const animating = sources.filter((f) => /\.animate\(|style\.transition = `|behavior: .*'smooth'/.test(f.text));
    expect(animating.map((f) => f.path).sort()).toEqual([
      join('components', 'BoardEditor.tsx'),
      join('components', 'ChecklistNoteEditor.tsx'),
      join('lib', 'flip.ts'),
      join('lib', 'noteWindowTransition.ts'),
      join('pages', 'NotesView.tsx'),
    ]);
    for (const f of animating) expect(f.text, f.path).toContain('motionAllowed()');
  });

  it('each asks at the moment it would move', () => {
    const src = (p: string) => sources.find((f) => f.path === p)!.text;
    expect(src(join('lib', 'noteWindowTransition.ts'))).toContain('return motionAllowed();');
    expect(src(join('components', 'BoardEditor.tsx'))).toContain("behavior: motionAllowed() ? 'smooth' : 'auto'");
    expect(src(join('lib', 'flip.ts'))).toMatch(/if \(!motionAllowed\(\)\) return;\s*\n\s*const scrolls = new Map/);
    expect(src(join('pages', 'NotesView.tsx'))).toContain("if (!card || typeof clone.animate !== 'function' || !motionAllowed()) { clone.remove(); return; }");
    const list = src(join('components', 'ChecklistNoteEditor.tsx'));
    expect(list).toContain("if (!motionAllowed()) rows.forEach((r) => { r.style.transition = 'none'; });");
    expect(list).toMatch(/if \(!motionAllowed\(\)\) \{\s*finishCommit\(\);\s*return;\s*\}/);
  });

  it('Settings shows the switch, off and fixed with a line saying why when the system asks for less motion', () => {
    const panel = sources.find((f) => f.path === join('components', 'SettingsPanel.tsx'))!.text;
    expect(panel).toContain('checked={settingsStore.settings().animations && !systemReducesMotion()}');
    expect(panel).toContain('disabled={systemReducesMotion()}');
    expect(panel).toContain('onChange={(e) => settingsStore.setAnimations(e.currentTarget.checked)}');
    expect(panel).toMatch(/<Show when=\{systemReducesMotion\(\)\}>\s*<span class="settings-check-desc">\{t\('settings\.animationsSystemOff'\)\}<\/span>/);
  });
});
