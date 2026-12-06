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
  SHARED_PART_BYTES, doneWithShared, handSharedTo, isSharedBatch, readShared, shellSharesIn, skippedMessage,
  takeSharedFor,
} from './shellShared';

/** Files shared into the app, read from the shell (lib/shellShared.ts). */

type W = Window & { pingolinSave?: unknown; __pingolinSharedIn?: unknown };
const BATCH = '0b8e2f5c-3a7d-4c1e-9f60-2d4b8a1c7e93';

const bytesOf = (n: number, seed = 3) => {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = (i * 7 + seed) & 0xff;
  return out;
};
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && Buffer.compare(a, b) === 0;

/**
 * A shell keeping one share, answering like the apps: the list, each file in
 * 2 MB parts, and `shared-done`. `change` lets a test spoil an answer.
 */
function sharingShell(
  files: Array<{ name: string; type: string; bytes?: Uint8Array; skipped?: string }>,
  change: (m: Record<string, unknown>, answer: Record<string, unknown>) => Record<string, unknown> | null = (_, a) => a,
) {
  const posted: Record<string, unknown>[] = [];
  const hook = {
    onmessage: null as ((e: { data: unknown }) => void) | null,
    postMessage(message: string) {
      const m = JSON.parse(message) as Record<string, unknown>;
      posted.push(m);
      let answer: Record<string, unknown> = { id: m.id, op: m.op, ok: false };
      if (m.id === BATCH && m.op === 'shared-list') {
        answer = {
          id: m.id, op: m.op, ok: true,
          files: files.map(f => f.skipped
            ? { name: f.name, type: f.type, size: 0, skipped: f.skipped }
            : { name: f.name, type: f.type, size: f.bytes!.length }),
        };
      } else if (m.id === BATCH && m.op === 'shared-part') {
        const f = files[m.file as number];
        const index = m.index as number;
        const slice = f?.bytes?.subarray(index * SHARED_PART_BYTES, (index + 1) * SHARED_PART_BYTES);
        answer = slice
          ? { id: m.id, op: m.op, file: m.file, index, ok: true, dataBase64: Buffer.from(slice).toString('base64') }
          : { id: m.id, op: m.op, file: m.file, index, ok: false };
      } else if (m.op === 'shared-done') {
        return;
      }
      const out = change(m, answer);
      if (out) setTimeout(() => hook.onmessage?.({ data: JSON.stringify(out) }), 0);
    },
  };
  (window as W).pingolinSave = hook;
  (window as W).__pingolinSharedIn = 1;
  return { hook, posted };
}

beforeEach(() => {
  vi.stubGlobal('window', {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('a share kept by the shell', () => {
  it('is read whole: every file, byte for byte, with its name and type', async () => {
    const video = bytesOf(2 * SHARED_PART_BYTES + 12345);
    const photo = bytesOf(1000, 9);
    const { posted } = sharingShell([
      { name: 'clip.mp4', type: 'video/mp4', bytes: video },
      { name: 'photo.jpg', type: 'image/jpeg', bytes: photo },
    ]);
    const got = await readShared(BATCH);
    expect(got).not.toBeNull();
    expect(got!.skipped).toEqual([]);
    expect(got!.files.map(f => [f.name, f.type, f.size])).toEqual([
      ['clip.mp4', 'video/mp4', video.length],
      ['photo.jpg', 'image/jpeg', photo.length],
    ]);
    expect(same(new Uint8Array(await got!.files[0].arrayBuffer()), video)).toBe(true);
    expect(same(new Uint8Array(await got!.files[1].arrayBuffer()), photo)).toBe(true);
    expect(posted.filter(m => m.op === 'shared-part').map(m => `${m.file}:${m.index}`))
      .toEqual(['0:0', '0:1', '0:2', '1:0']);
  });

  it('names the files the shell did not keep (over the limit)', async () => {
    sharingShell([
      { name: 'huge.mov', type: 'video/quicktime', skipped: 'too-large' },
      { name: 'a.pdf', type: 'application/pdf', bytes: bytesOf(10) },
    ]);
    const got = await readShared(BATCH);
    expect(got!.skipped).toEqual([{ name: 'huge.mov', reason: 'too-large' }]);
    expect(got!.files.map(f => f.name)).toEqual(['a.pdf']);
  });

  it('the note says what did not come, and why', () => {
    expect(skippedMessage([])).toBe('');
    expect(skippedMessage([{ name: 'a.mov', reason: 'too-large' }, { name: 'b', reason: 'unreadable' }]))
      .toBe('File too large: a.mov (max 100 MB)');
    expect(skippedMessage([{ name: 'b.jpg', reason: 'too-many' }, { name: 'c.jpg', reason: 'unreadable' }]))
      .toBe("Couldn't add: b.jpg, c.jpg");
  });

  it('an empty file is one empty part', async () => {
    sharingShell([{ name: 'empty.txt', type: 'text/plain', bytes: new Uint8Array(0) }]);
    const got = await readShared(BATCH);
    expect(got!.files[0].size).toBe(0);
  });

  it('is nothing when the shell stops short: a refused part, a short file, bad data', async () => {
    sharingShell([{ name: 'a', type: 'x/y', bytes: bytesOf(SHARED_PART_BYTES + 5) }],
      (m, a) => (m.op === 'shared-part' && m.index === 1 ? { ...a, ok: false } : a));
    expect(await readShared(BATCH)).toBeNull();
    sharingShell([{ name: 'a', type: 'x/y', bytes: bytesOf(100) }],
      (m, a) => (m.op === 'shared-part' ? { ...a, dataBase64: Buffer.from(bytesOf(99)).toString('base64') } : a));
    expect(await readShared(BATCH)).toBeNull();
    sharingShell([{ name: 'a', type: 'x/y', bytes: bytesOf(100) }],
      (m, a) => (m.op === 'shared-part' ? { ...a, dataBase64: 42 } : a));
    expect(await readShared(BATCH)).toBeNull();
    sharingShell([{ name: 'a', type: 'x/y', bytes: bytesOf(100) }],
      (m, a) => (m.op === 'shared-list' ? { ...a, files: [{ name: 'a', size: -1 }] } : a));
    expect(await readShared(BATCH)).toBeNull();
  });

  it('is nothing from a shell that does not keep shares, or for an id it never made', async () => {
    sharingShell([{ name: 'a', type: 'x/y', bytes: bytesOf(10) }]);
    expect(await readShared('../../etc/passwd')).toBeNull();
    (window as W).__pingolinSharedIn = undefined;
    expect(shellSharesIn()).toBe(false);
    expect(await readShared(BATCH)).toBeNull();
  });

  it('is nothing when the shell does not answer in time', async () => {
    vi.useFakeTimers();
    sharingShell([{ name: 'a', type: 'x/y', bytes: bytesOf(10) }], () => null);
    const got = readShared(BATCH);
    await vi.advanceTimersByTimeAsync(31_000);
    expect(await got).toBeNull();
  });

  it('is let go of once read: the shell is told', () => {
    const { posted } = sharingShell([]);
    doneWithShared(BATCH);
    doneWithShared('not-an-id');
    expect(posted).toEqual([{ op: 'shared-done', id: BATCH }]);
  });
});

describe('from the /new link to the note window', () => {
  it('a share waits for its note, and is taken once', () => {
    handSharedTo('note-1', BATCH);
    handSharedTo('note-2', 'not-an-id');
    expect(takeSharedFor('note-2')).toBeUndefined();
    expect(takeSharedFor('note-1')).toBe(BATCH);
    expect(takeSharedFor('note-1')).toBeUndefined();
  });

  it('an id is a lowercase UUID, as the shells make them', () => {
    expect(isSharedBatch(BATCH)).toBe(true);
    expect(isSharedBatch(BATCH.toUpperCase())).toBe(false);
    expect(isSharedBatch(`${BATCH}/..`)).toBe(false);
    expect(isSharedBatch(undefined)).toBe(false);
  });
});
