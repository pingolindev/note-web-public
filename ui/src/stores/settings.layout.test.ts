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

import { describe, it, expect, vi, afterEach } from 'vitest';

/**
 * The layout setting: Grid (the default) or List, per device.
 *
 * The store reads storage and puts its classes on <html> when it is first
 * imported, which is the moment that matters (the entry imports it so the boot
 * skeleton follows the setting). So every case here loads the module anew
 * against its own storage and its own <html>, the way a page load does.
 */
const KEY = 'pingolin_note_settings';

function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() { return m.size; },
    clear: () => m.clear(),
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    key: (i: number) => [...m.keys()][i] ?? null,
    removeItem: (k: string) => { m.delete(k); },
    setItem: (k: string, v: string) => { m.set(k, String(v)); },
  } as Storage;
}

/** Just enough of `document` for the store: <html>'s class list. */
function fakeDocument() {
  const classes = new Set<string>();
  const classList = {
    add: (...c: string[]) => { c.forEach(x => classes.add(x)); },
    remove: (...c: string[]) => { c.forEach(x => classes.delete(x)); },
    contains: (c: string) => classes.has(c),
    toggle: (c: string, force?: boolean) => {
      const on = force ?? !classes.has(c);
      if (on) classes.add(c); else classes.delete(c);
      return on;
    },
  };
  return { doc: { documentElement: { classList } }, classes };
}

/** A page load: the module evaluated afresh over `storage`. */
async function pageLoad(storage: Storage) {
  vi.resetModules();
  const { doc, classes } = fakeDocument();
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('document', doc);
  const mod = await import('./settings');
  return { ...mod, classes };
}

const stored = (storage: Storage) => JSON.parse(storage.getItem(KEY) ?? 'null');

afterEach(() => { vi.unstubAllGlobals(); });

describe('the notes layout setting', () => {
  it('is the grid on a device that never chose, and the page carries no list class', async () => {
    const { settingsStore, classes, LIST_LAYOUT_CLASS } = await pageLoad(memoryStorage());
    expect(settingsStore.settings().layout).toBe('grid');
    expect(classes.has(LIST_LAYOUT_CLASS)).toBe(false);
  });

  it('List puts the class on <html> and is stored; Grid takes it off again', async () => {
    const storage = memoryStorage();
    const { settingsStore, classes, LIST_LAYOUT_CLASS } = await pageLoad(storage);

    settingsStore.setLayout('list');
    expect(settingsStore.settings().layout).toBe('list');
    expect(classes.has(LIST_LAYOUT_CLASS)).toBe(true);
    expect(stored(storage).layout).toBe('list');

    settingsStore.setLayout('grid');
    expect(classes.has(LIST_LAYOUT_CLASS)).toBe(false);
    expect(stored(storage).layout).toBe('grid');
  });

  it('a chosen List is back on the next page load, before anything renders', async () => {
    const storage = memoryStorage();
    (await pageLoad(storage)).settingsStore.setLayout('list');

    const again = await pageLoad(storage);
    expect(again.settingsStore.settings().layout).toBe('list');
    // Applied by the import alone: nothing has called a setter on this load.
    expect(again.classes.has(again.LIST_LAYOUT_CLASS)).toBe(true);
  });

  it('settings saved before the option existed keep every choice and get the grid', async () => {
    const storage = memoryStorage();
    storage.setItem(KEY, JSON.stringify({
      theme: 'dark', editorMode: 'hybrid', alwaysMaximize: true, interpretMarkdown: true,
    }));
    const { settingsStore, classes, LIST_LAYOUT_CLASS } = await pageLoad(storage);
    expect(settingsStore.settings()).toEqual({
      theme: 'dark', editorMode: 'hybrid', alwaysMaximize: true, interpretMarkdown: true, layout: 'grid',
      // Saved before "Use a different default on this device" existed: off, following the account.
      editorModePerDevice: false,
      // Saved before the Animations switch existed: on, the default.
      animations: true,
    });
    expect(classes.has(LIST_LAYOUT_CLASS)).toBe(false);
    expect(classes.has('dark')).toBe(true);
  });

  it.each([['masonry'], [1], [null], [{ cols: 1 }]])(
    'a stored layout of %j is not a layout, so it is the grid',
    async (value) => {
      const storage = memoryStorage();
      storage.setItem(KEY, JSON.stringify({ theme: 'light', layout: value }));
      const { settingsStore, classes, LIST_LAYOUT_CLASS } = await pageLoad(storage);
      expect(settingsStore.settings().layout).toBe('grid');
      expect(settingsStore.settings().theme).toBe('light');
      expect(classes.has(LIST_LAYOUT_CLASS)).toBe(false);
    },
  );

  it('the theme and the layout leave each other alone', async () => {
    const storage = memoryStorage();
    const { settingsStore, classes, LIST_LAYOUT_CLASS } = await pageLoad(storage);

    settingsStore.setLayout('list');
    settingsStore.setTheme('dark');
    expect(classes.has(LIST_LAYOUT_CLASS)).toBe(true);
    expect(classes.has('dark')).toBe(true);

    // applyTheme clears its own classes before adding one; it must not take
    // the layout's class with them.
    settingsStore.setTheme('system');
    expect(classes.has(LIST_LAYOUT_CLASS)).toBe(true);
    expect(classes.has('dark')).toBe(false);

    settingsStore.setLayout('grid');
    settingsStore.setLayout('list');
    expect(stored(storage)).toMatchObject({ theme: 'system', layout: 'list' });
  });
});
