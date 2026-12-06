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

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { canScan, scanDocument } from './shellScan';

/** A document scan, asked of the app (lib/shellScan.ts). */

type W = Window & { pingolinSave?: unknown; __pingolinSharedIn?: unknown; __pingolinScan?: unknown };
const BATCH = '7c1d9a24-5b3e-4f80-a6d2-91e0c4b7f358';
const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);

/** An app that answers a scan with `scan` and serves the batch like a share. */
function scanningShell(scan: Record<string, unknown> | null) {
  const posted: Record<string, unknown>[] = [];
  const hook = {
    onmessage: null as ((e: { data: unknown }) => void) | null,
    postMessage(message: string) {
      const m = JSON.parse(message) as Record<string, unknown>;
      posted.push(m);
      let answer: Record<string, unknown> | null = null;
      if (m.op === 'scan') answer = scan && { id: m.id, op: m.op, ...scan };
      else if (m.op === 'shared-list' && m.id === BATCH) {
        answer = { id: m.id, op: m.op, ok: true, files: [{ name: 'Scan 2026-11-27 10.05.pdf', type: 'application/pdf', size: PDF.length }] };
      } else if (m.op === 'shared-part' && m.id === BATCH) {
        answer = { id: m.id, op: m.op, file: m.file, index: m.index, ok: true, dataBase64: Buffer.from(PDF).toString('base64') };
      }
      if (answer) setTimeout(() => hook.onmessage?.({ data: JSON.stringify(answer) }), 0);
    },
  };
  (window as W).pingolinSave = hook;
  (window as W).__pingolinSharedIn = 1;
  (window as W).__pingolinScan = 1;
  return { posted };
}

beforeEach(() => {
  vi.stubGlobal('window', {});
  vi.stubGlobal('crypto', { randomUUID: () => 'f2a8c3e1-0d4b-4c7a-9e65-3b1d8f2a6c90' });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('a document scan', () => {
  it('is offered only where the app says it can scan', () => {
    expect(canScan()).toBe(false); // a browser
    scanningShell(null);
    expect(canScan()).toBe(true);
    delete (window as W).__pingolinScan;
    expect(canScan()).toBe(false); // an app without a scanner
  });

  it("brings back the app's PDF, read like a share, and lets the app's copy go", async () => {
    const { posted } = scanningShell({ ok: true, shared: BATCH });
    const got = await scanDocument();
    expect(got).not.toBe('failed');
    expect(got).not.toBe('cancelled');
    const files = (got as { files: File[] }).files;
    expect(files.map(f => [f.name, f.type, f.size])).toEqual([['Scan 2026-11-27 10.05.pdf', 'application/pdf', PDF.length]]);
    expect(posted.map(m => m.op)).toEqual(['scan', 'shared-list', 'shared-part', 'shared-done']);
    // Every request starts with its step: the iOS shim routes on it.
    expect(Object.keys(posted[0])[0]).toBe('op');
  });

  it('says cancelled when the person backed out, and failed otherwise', async () => {
    scanningShell({ ok: false, cancelled: true });
    expect(await scanDocument()).toBe('cancelled');
    scanningShell({ ok: false });
    expect(await scanDocument()).toBe('failed');
    scanningShell({ ok: true, shared: 'not a batch' });
    expect(await scanDocument()).toBe('failed');
  });

  it('fails when the app never answers', async () => {
    vi.useFakeTimers();
    scanningShell(null);
    const pending = scanDocument();
    await vi.advanceTimersByTimeAsync(30 * 60 * 1000 + 1);
    expect(await pending).toBe('failed');
  });
});
