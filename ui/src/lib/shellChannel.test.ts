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
import { askShell, shellHook, tellShell, type ShellHook } from './shellChannel';

/** The shell's file channel (lib/shellChannel.ts): requests, and answers matched to them. */

beforeEach(() => {
  vi.stubGlobal('window', {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function hook() {
  const sent: Record<string, unknown>[] = [];
  const h: ShellHook & { answer(a: Record<string, unknown>): void } = {
    onmessage: null,
    postMessage(m: string) { sent.push(JSON.parse(m)); },
    answer(a) { h.onmessage?.({ data: JSON.stringify(a) }); },
  };
  return { h, sent };
}

describe('the shell channel', () => {
  it('finds the shell’s object, or says there is none', () => {
    expect(shellHook()).toBeNull();
    (window as unknown as { pingolinSave: unknown }).pingolinSave = { postMessage() {} };
    expect(shellHook()).not.toBeNull();
  });

  it('two conversations at once each get their own answers', async () => {
    const { h, sent } = hook();
    const a = askShell(h, { op: 'part', id: 'save-1', index: 0 }, 1000);
    const b = askShell(h, { op: 'shared-part', id: 'batch-1', file: 0, index: 0 }, 1000);
    expect(sent.map(m => m.op)).toEqual(['part', 'shared-part']);
    h.answer({ id: 'batch-1', op: 'shared-part', file: 0, index: 0, ok: true, dataBase64: 'AA==' });
    h.answer({ id: 'save-1', op: 'part', index: 0, ok: false });
    expect(await a).toMatchObject({ id: 'save-1', ok: false });
    expect(await b).toMatchObject({ id: 'batch-1', ok: true, dataBase64: 'AA==' });
  });

  it('an answer for another part, file or request is not taken', async () => {
    vi.useFakeTimers();
    const { h } = hook();
    const a = askShell(h, { op: 'shared-part', id: 'b', file: 1, index: 2 }, 1000);
    h.answer({ id: 'b', op: 'shared-part', file: 1, index: 1, ok: true });
    h.answer({ id: 'b', op: 'shared-part', file: 0, index: 2, ok: true });
    h.answer({ id: 'c', op: 'shared-part', file: 1, index: 2, ok: true });
    h.onmessage?.({ data: 'not json' });
    h.answer({ id: 'b', op: 'shared-part', file: 1, index: 2, ok: true, n: 'this one' });
    expect(await a).toMatchObject({ n: 'this one' });
  });

  it('no answer in time is null, and a late one is dropped', async () => {
    vi.useFakeTimers();
    const { h } = hook();
    const a = askShell(h, { op: 'shared-list', id: 'b' }, 1000);
    await vi.advanceTimersByTimeAsync(1001);
    expect(await a).toBeNull();
    h.answer({ id: 'b', op: 'shared-list', ok: true });
  });

  it('every request starts with its op, however it was written', () => {
    const raw: string[] = [];
    const h: ShellHook = { postMessage: (m) => { raw.push(m); } };
    void askShell(h, { id: 'x', op: 'shared-list' } as { id: string; op: string }, 10);
    tellShell(h, { id: 'x', op: 'shared-done' } as { id: string; op: string });
    expect(raw.every(m => m.startsWith('{"op":'))).toBe(true);
  });
});
