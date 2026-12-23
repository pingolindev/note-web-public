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

/**
 * The Animations setting: on by default, per device, kept in the device's
 * settings (pingolin_note_settings) like the theme and the layout. The store
 * reads it and marks <html> when it is first imported, as a page load does, so
 * each case loads the module anew over its own storage and <html>.
 */
const KEY = 'pingolin_note_settings';

function memoryStorage(seed?: unknown): Storage {
  const m = new Map<string, string>();
  if (seed !== undefined) m.set(KEY, JSON.stringify(seed));
  return {
    get length() { return m.size; },
    clear: () => m.clear(),
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    key: (i: number) => [...m.keys()][i] ?? null,
    removeItem: (k: string) => { m.delete(k); },
    setItem: (k: string, v: string) => { m.set(k, String(v)); },
  } as Storage;
}

/** Enough of <html> for the store: its classes and its attributes. */
function fakeDocument() {
  const classes = new Set<string>();
  const attrs = new Map<string, string>();
  const documentElement = {
    classList: {
      add: (...c: string[]) => { c.forEach(x => classes.add(x)); },
      remove: (...c: string[]) => { c.forEach(x => classes.delete(x)); },
      contains: (c: string) => classes.has(c),
      toggle: (c: string, force?: boolean) => { const on = force ?? !classes.has(c); if (on) classes.add(c); else classes.delete(c); return on; },
    },
    setAttribute: (k: string, v: string) => { attrs.set(k, v); },
    removeAttribute: (k: string) => { attrs.delete(k); },
  };
  return { doc: { documentElement }, attrs };
}

async function pageLoad(storage: Storage, { reduce = false } = {}) {
  vi.resetModules();
  const { doc, attrs } = fakeDocument();
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('document', doc);
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('prefers-reduced-motion') && reduce, addEventListener: () => {} }));
  const store = await import('./settings');
  const motion = await import('../lib/motion');
  return { ...store, motion, attrs };
}
const stored = (storage: Storage) => JSON.parse(storage.getItem(KEY) ?? 'null');

afterEach(() => { vi.unstubAllGlobals(); });

describe('the Animations setting', () => {
  it('is on for a device that never chose, and nothing is marked', async () => {
    const { settingsStore, motion, attrs } = await pageLoad(memoryStorage());
    expect(settingsStore.settings().animations).toBe(true);
    expect(motion.motionAllowed()).toBe(true);
    expect(attrs.get('data-motion')).toBeUndefined();
  });

  it('turned off: stored on this device, motion stops at once, and <html> says so', async () => {
    const storage = memoryStorage();
    const { settingsStore, motion, attrs } = await pageLoad(storage);
    settingsStore.setAnimations(false);
    expect(stored(storage).animations).toBe(false);
    expect(motion.motionAllowed()).toBe(false);
    expect(attrs.get('data-motion')).toBe('off');
    settingsStore.setAnimations(true);
    expect(stored(storage).animations).toBe(true);
    expect(attrs.get('data-motion')).toBeUndefined();
  });

  it('stays off after a reload, and the other settings stay as they were', async () => {
    const { settingsStore, motion, attrs } = await pageLoad(memoryStorage({ theme: 'dark', layout: 'list', animations: false }));
    expect(settingsStore.settings().animations).toBe(false);
    expect(settingsStore.settings().theme).toBe('dark');
    expect(motion.motionAllowed()).toBe(false);
    expect(attrs.get('data-motion')).toBe('off');
  });

  it('a stored value that is not true or false counts as never chosen', async () => {
    const { settingsStore } = await pageLoad(memoryStorage({ animations: 'no' }));
    expect(settingsStore.settings().animations).toBe(true);
  });

  it('the system asking for less motion wins over it, from the first paint', async () => {
    const { settingsStore, motion, attrs } = await pageLoad(memoryStorage(), { reduce: true });
    expect(settingsStore.settings().animations).toBe(true);
    expect(motion.motionAllowed()).toBe(false);
    expect(attrs.get('data-motion')).toBe('off');
  });
});
