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

import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';
import { BOARDS_ON_DEV, BOARDS_ON_PROD, boardsOffered } from './offered';

const storage = (flag: string | null) => ({ getItem: (k: string) => (k === 'note-boards' ? flag : null) });
/** What `location.hostname` says on a page at this address. */
const hostOf = (url: string) => new URL(url).hostname;

describe('where a board can be made', () => {
  it('on the dev site and its pages', () => {
    expect(BOARDS_ON_DEV).toBe(true);
    expect(boardsOffered('note.pingolindev.com', storage(null))).toBe(true);
    expect(boardsOffered('localhost', storage(null))).toBe(true);
    expect(boardsOffered('127.0.0.1', storage(null))).toBe(true);
  });

  // Boards can be made on every production host.
  describe('on every production surface', () => {
    it('the web, note.pingolin.com', () => {
      expect(BOARDS_ON_PROD).toBe(true);
      expect(boardsOffered(hostOf('https://note.pingolin.com/'), storage(null))).toBe(true);
    });

    it('Note for iPhone, whose Release build loads https://note.pingolin.com', () => {
      // note-ios App/Configuration.swift, webBaseURL: `case .production: return "https://note.pingolin.com"`,
      // which WebShellView.loadHome() loads (pinned in note-ios WebShellHostTests).
      expect(boardsOffered(hostOf('https://note.pingolin.com'), storage(null))).toBe(true);
    });

    it('Note for Android, whose prod flavour serves its bundled copy of this page at https://note.pingolin.com/', () => {
      // note-android app/build.gradle.kts, flavour "prod": NOTE_API_BASE_URL "https://note.pingolin.com/".
      // WebAppAssets answers the page's requests with the bundle and keeps their origin, and WebAppActivity
      // opens `$NOTE_API_BASE_URL/note/<id>` (pinned in note-android BundledPageHostTest).
      expect(boardsOffered(hostOf('https://note.pingolin.com/note/7d3c2a4e-58a1-4f0b-9c55-2f6b0e1d9a10'), storage(null))).toBe(true);
    });

    it('decided by the page\'s host alone, so the APK\'s bundle answers as the site does', () => {
      // The APK bundles the same build of this page as the site at that commit, whose only build
      // arguments are its commit and version: a build flag could not tell prod apart.
      const src = readFileSync(join(__dirname, 'offered.ts'), 'utf8');
      expect(src).not.toMatch(/import\.meta\.env|process\.env/);
      expect(src).toContain('location.hostname');
    });
  });

  it('nowhere else unless this browser asks for it', () => {
    expect(boardsOffered('preview.example.test', storage(null))).toBe(false);
    expect(boardsOffered('preview.example.test', storage('on'))).toBe(true);
    expect(boardsOffered('pingolindev.com.example.test', storage(null))).toBe(false);
    expect(boardsOffered('pingolin.com.example.test', storage(null))).toBe(false);
    expect(boardsOffered('notpingolin.com', storage(null))).toBe(false);
  });

  it('a storage that throws offers nothing more', () => {
    expect(boardsOffered('example.test', { getItem: () => { throw new Error('blocked'); } })).toBe(false);
  });
});
