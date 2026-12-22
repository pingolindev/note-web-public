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

import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { shellSignOutScheme, signOutInShell } from './shellSignOut';

/** Sign-out inside the apps (lib/shellSignOut.ts). */

const SRC = join(__dirname, '..');
const read = (path: string) => readFileSync(join(SRC, path), 'utf8');

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('signOutInShell', () => {
  it("hands the sign-out to the app's scheme", () => {
    const location = { href: 'https://note.pingolindev.com/' };
    vi.stubGlobal('window', { __pingolinShellSignOut: 'pingolin-signout', location });
    expect(signOutInShell()).toBe(true);
    expect(location.href).toBe('pingolin-signout://go');
  });

  it('leaves a browser to the page (no scheme, or not a scheme)', () => {
    for (const scheme of [undefined, '', 42, 'https://account.pingolin.com/login', 'javascript:alert(1)']) {
      const location = { href: 'https://note.pingolin.com/' };
      vi.stubGlobal('window', { __pingolinShellSignOut: scheme, location });
      expect(shellSignOutScheme()).toBeNull();
      expect(signOutInShell()).toBe(false);
      expect(location.href).toBe('https://note.pingolin.com/');
    }
  });

  it('has no window to read outside a page', () => {
    vi.stubGlobal('window', undefined);
    expect(shellSignOutScheme()).toBeNull();
  });
});

describe('every sign-out button asks the app first', () => {
  it('on the waiting-for-a-parent page', () => {
    const page = read('components/AwaitingParent.tsx');
    expect(page).toContain("import { signOutInShell } from '../lib/shellSignOut';");
    expect(page).toContain('onClick={() => { if (!signOutInShell()) void authStore.logout(); }}');
    expect(page).not.toContain('onClick={() => authStore.logout()}');
  });

  it("in the notes page's header", () => {
    const page = read('pages/NotesView.tsx');
    expect(page).toContain("import { signOutInShell } from '../lib/shellSignOut';");
    expect(page).toMatch(/onClick=\{async \(\) => \{[\s\S]{0,400}if \(signOutInShell\(\)\) return;/);
  });

  it('on the under-review screen', () => {
    const app = read('App.tsx');
    expect(app).toContain("import { signOutInShell } from './lib/shellSignOut';");
    expect(app).toContain('onClick={() => { if (!signOutInShell()) void authStore.logout(); }}');
  });

  it('nowhere calls logout() straight from a button', () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(join(SRC, dir), { withFileTypes: true })) {
        const path = dir ? `${dir}/${entry.name}` : entry.name;
        if (entry.isDirectory()) walk(path);
        else if (entry.name.endsWith('.tsx') && /onClick=\{\s*(async\s*)?\(\)\s*=>\s*authStore\.logout\(\)\s*\}/.test(read(path))) offenders.push(path);
      }
    };
    walk('');
    expect(offenders).toEqual([]);
  });
});
