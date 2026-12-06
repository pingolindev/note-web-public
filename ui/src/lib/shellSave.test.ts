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
import {
  SHELL_SAVE_ANSWER_MS, SHELL_SAVE_MAX_BYTES, SHELL_SAVE_PART_BYTES, SHELL_SAVE_PARTS_MAX_BYTES,
  shellSave, shellSaveOk,
} from './shellSave';

/** Handing a file to the app shell (lib/shellSave.ts): one message, or in parts. */

type Msg = Record<string, unknown>;
type W = Window & { pingolinSave?: unknown; __pingolinSaveParts?: unknown };

const b64 = (s: string) => new Uint8Array(Buffer.from(s, 'base64'));
const bytesOf = (n: number) => {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = (i * 7 + 3) & 0xff;
  return out;
};
/** Byte equality without a per-element diff of megabytes. */
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && Buffer.compare(a, b) === 0;

/**
 * A shell like the apps': takes `begin`/`part`/`end`, assembles the file, and
 * answers each on `onmessage` (asynchronously, as a WebView does). `refuse`
 * makes it say no to one step; `silent` makes it never answer one.
 */
function partsShell(opts: { refuse?: (m: Msg) => boolean; silent?: (m: Msg) => boolean } = {}) {
  const posted: Msg[] = [];
  const files: Array<{ filename: string; mimeType: string; bytes: Uint8Array }> = [];
  let open: { id: string; filename: string; mimeType: string; chunks: Uint8Array[] } | null = null;
  const hook = {
    onmessage: null as ((e: { data: unknown }) => void) | null,
    postMessage(message: string) {
      const m = JSON.parse(message) as Msg;
      posted.push(m);
      if (opts.silent?.(m)) return;
      let ok = !opts.refuse?.(m);
      if (ok && m.op === 'begin') open = { id: m.id as string, filename: m.filename as string, mimeType: m.mimeType as string, chunks: [] };
      if (ok && m.op === 'part') open?.chunks.push(b64(m.dataBase64 as string));
      if (ok && m.op === 'end' && open) {
        const all = new Uint8Array(open.chunks.reduce((n, c) => n + c.length, 0));
        let at = 0;
        for (const c of open.chunks) { all.set(c, at); at += c.length; }
        files.push({ filename: open.filename, mimeType: open.mimeType, bytes: all });
        open = null;
      }
      if (m.op === 'abort') { open = null; return; }
      if (!ok && m.op !== 'begin') open = null;
      const answer = JSON.stringify({ id: m.id, op: m.op, ...(m.op === 'part' ? { index: m.index } : {}), ok });
      setTimeout(() => hook.onmessage?.({ data: answer }), 0);
    },
  };
  return { hook, posted, files };
}

// The unit tests run without a DOM: the page's window is a plain object here.
beforeEach(() => {
  vi.stubGlobal('window', {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('no shell', () => {
  it('says so, and the caller keeps the browser download', async () => {
    expect(await shellSave('a.txt', 'text/plain', 'hi')).toBe('unavailable');
  });
});

describe('a shell without parts (an iOS app from before them)', () => {
  it('gets one message with the whole file, unanswered', async () => {
    const posted: string[] = [];
    (window as W).pingolinSave = { postMessage: (m: string) => posted.push(m) };
    const data = bytesOf(1000);
    expect(await shellSave('a.bin', 'application/octet-stream', new Blob([data]))).toBe('handed');
    expect(posted).toHaveLength(1);
    const m = JSON.parse(posted[0]);
    expect(m.filename).toBe('a.bin');
    expect(m.op).toBeUndefined();
    expect(same(b64(m.dataBase64), data)).toBe(true);
  });
  it('stops at the one-message limit, posting nothing', async () => {
    const posted: string[] = [];
    (window as W).pingolinSave = { postMessage: (m: string) => posted.push(m) };
    expect(await shellSave('big.bin', '', new Blob([new Uint8Array(SHELL_SAVE_MAX_BYTES + 1)]))).toBe('too-large');
    expect(posted).toHaveLength(0);
  });
});

describe('a shell that takes parts', () => {
  const install = (shell: ReturnType<typeof partsShell>) => {
    (window as W).pingolinSave = shell.hook;
    (window as W).__pingolinSaveParts = 1;
  };

  it('gets begin, every part in order, then end; the file it writes is the file', async () => {
    const shell = partsShell();
    install(shell);
    const data = bytesOf(2 * SHELL_SAVE_PART_BYTES + 12345);
    const result = await shellSave('video.mp4', 'video/mp4', new Blob([data]));
    expect(result).toBe('saved');
    expect(shellSaveOk(result)).toBe(true);
    expect(shell.posted.map(m => m.op)).toEqual(['begin', 'part', 'part', 'part', 'end']);
    expect(shell.posted[0]).toMatchObject({ filename: 'video.mp4', mimeType: 'video/mp4', size: data.length, parts: 3 });
    expect(shell.posted.slice(1, 4).map(m => m.index)).toEqual([0, 1, 2]);
    expect(shell.files).toHaveLength(1);
    expect(same(shell.files[0].bytes, data)).toBe(true);
  });

  it('takes a file over the one-message limit', async () => {
    const shell = partsShell();
    install(shell);
    const data = new Uint8Array(SHELL_SAVE_MAX_BYTES + 5);
    data[data.length - 1] = 9;
    expect(await shellSave('big.bin', '', new Blob([data]))).toBe('saved');
    expect(shell.files[0].bytes.length).toBe(data.length);
    expect(shell.files[0].bytes[data.length - 1]).toBe(9);
    expect(shell.files[0].mimeType).toBe('application/octet-stream');
  });

  it('takes text (the backup export) and an empty file', async () => {
    const shell = partsShell();
    install(shell);
    expect(await shellSave('backup.json', 'application/json', '{"a":"é"}')).toBe('saved');
    expect(new TextDecoder().decode(shell.files[0].bytes)).toBe('{"a":"é"}');
    expect(await shellSave('empty.txt', 'text/plain', '')).toBe('saved');
    expect(shell.files[1].bytes.length).toBe(0);
    expect(shell.posted.filter(m => m.op === 'begin').at(-1)).toMatchObject({ size: 0, parts: 1 });
  });

  it('a refused part fails the save, and the shell is told to drop it', async () => {
    const shell = partsShell({ refuse: m => m.op === 'part' && m.index === 1 });
    install(shell);
    const result = await shellSave('v.mp4', 'video/mp4', new Blob([bytesOf(3 * SHELL_SAVE_PART_BYTES)]));
    expect(result).toBe('failed');
    expect(shellSaveOk(result)).toBe(false);
    expect(shell.posted.map(m => m.op)).toEqual(['begin', 'part', 'part', 'abort']);
    expect(shell.files).toHaveLength(0);
  });

  it('a refused end (the write failed) fails the save', async () => {
    const shell = partsShell({ refuse: m => m.op === 'end' });
    install(shell);
    expect(await shellSave('a.txt', 'text/plain', 'x')).toBe('failed');
  });

  it('a shell that does not answer fails the save in time', async () => {
    vi.useFakeTimers();
    const shell = partsShell({ silent: m => m.op === 'part' });
    install(shell);
    const done = shellSave('a.txt', 'text/plain', 'x');
    await vi.advanceTimersByTimeAsync(SHELL_SAVE_ANSWER_MS + 10);
    expect(await done).toBe('failed');
    expect(shell.posted.map(m => m.op)).toEqual(['begin', 'part', 'abort']);
  });

  it('an answer for another save, or another step, is not taken for this one', async () => {
    vi.useFakeTimers();
    const shell = partsShell({ silent: m => m.op === 'begin' });
    install(shell);
    const done = shellSave('a.txt', 'text/plain', 'x');
    await vi.advanceTimersByTimeAsync(0);
    const begin = shell.posted[0];
    shell.hook.onmessage?.({ data: JSON.stringify({ id: 'someone-else', op: 'begin', ok: true }) });
    shell.hook.onmessage?.({ data: JSON.stringify({ id: begin.id, op: 'end', ok: true }) });
    shell.hook.onmessage?.({ data: 'not json' });
    await vi.advanceTimersByTimeAsync(10);
    expect(shell.posted).toHaveLength(1);
    shell.hook.onmessage?.({ data: JSON.stringify({ id: begin.id, op: 'begin', ok: true }) });
    await vi.advanceTimersByTimeAsync(10);
    expect(await done).toBe('saved');
  });

  it('two saves at once go one after the other', async () => {
    const shell = partsShell();
    install(shell);
    const [a, b] = await Promise.all([
      shellSave('a.bin', '', new Blob([bytesOf(SHELL_SAVE_PART_BYTES + 1)])),
      shellSave('b.bin', '', new Blob([bytesOf(10)])),
    ]);
    expect([a, b]).toEqual(['saved', 'saved']);
    const ops = shell.posted.map(m => `${m.op}:${(m.id as string).slice(0, 8)}`);
    const firstEnd = ops.findIndex(o => o.startsWith('end:'));
    const secondBegin = ops.findIndex((o, i) => i > 0 && o.startsWith('begin:'));
    expect(secondBegin).toBeGreaterThan(firstEnd);
    expect(shell.files.map(f => f.filename)).toEqual(['a.bin', 'b.bin']);
  });

  it('a file over the parts limit is refused before anything is sent', async () => {
    const shell = partsShell();
    install(shell);
    const huge = new Blob([new Uint8Array(1)]);
    Object.defineProperty(huge, 'size', { value: SHELL_SAVE_PARTS_MAX_BYTES + 1 });
    expect(await shellSave('huge.bin', '', huge)).toBe('too-large');
    expect(shell.posted).toHaveLength(0);
  });

  it('sends every step with its op first (the iOS shim routes on that)', async () => {
    const raw: string[] = [];
    const shell = partsShell();
    const post = shell.hook.postMessage.bind(shell.hook);
    shell.hook.postMessage = (m: string) => { raw.push(m); post(m); };
    install(shell);
    await shellSave('a.txt', 'text/plain', 'x');
    expect(raw.length).toBeGreaterThan(0);
    for (const m of raw) expect(m.startsWith('{"op":')).toBe(true);
  });
});
