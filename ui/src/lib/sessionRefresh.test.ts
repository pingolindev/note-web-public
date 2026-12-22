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

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/** What a browser tab's own refresh proves, and that it goes out once at a time. */

let mod: typeof import('./sessionRefresh');
let account: typeof import('./account');
let fetchMock: ReturnType<typeof vi.fn>;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

beforeEach(async () => {
  vi.resetModules();
  fetchMock = vi.fn(async () => json(200, { success: true, data: {} }));
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('window', { location: { reload: vi.fn() } });
  account = await import('./account');
  mod = await import('./sessionRefresh');
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('refreshSession', () => {
  it('a 2xx: refreshed', async () => {
    expect(await mod.refreshSession()).toBe('refreshed');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/v1/auth/refresh');
    expect(url).toBe(mod.SESSION_REFRESH_URL);
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('include');
  });

  it("auth's JSON 401 or 403: refused, the session's end", async () => {
    for (const status of [401, 403]) {
      fetchMock.mockResolvedValueOnce(json(status, { success: false, error: 'Session revoked' }));
      expect(await mod.refreshSession()).toBe('refused');
    }
  });

  it('no answer, or one that is not auth\'s: unknown', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    expect(await mod.refreshSession()).toBe('unknown');
    fetchMock.mockResolvedValueOnce(new Response('<html>challenge</html>', { status: 403 }));
    expect(await mod.refreshSession()).toBe('unknown');
    fetchMock.mockResolvedValueOnce(json(503, { success: false }));
    expect(await mod.refreshSession()).toBe('unknown');
    fetchMock.mockResolvedValueOnce(json(429, { success: false }));
    expect(await mod.refreshSession()).toBe('unknown');
  });

  it("names the tab's account once one is confirmed, and none before", async () => {
    await mod.refreshSession();
    expect(new Headers((fetchMock.mock.calls[0] as [string, RequestInit])[1].headers).get('X-Pingolin-Account')).toBeNull();
    const id = 'aaaaaaaa-0000-4000-8000-0000000000aa';
    account.setTabAccount(id);
    await mod.refreshSession();
    expect(new Headers((fetchMock.mock.calls[1] as [string, RequestInit])[1].headers).get('X-Pingolin-Account')).toBe(id);
  });

  it("another account's session (409 account_mismatch): the tab stops, and it is no outcome", async () => {
    const stop = vi.fn();
    account.onAccountMismatch(stop);
    account.setTabAccount('aaaaaaaa-0000-4000-8000-0000000000aa');
    fetchMock.mockResolvedValueOnce(json(409, { success: false, error_code: 'account_mismatch' }));
    await expect(mod.refreshSession()).rejects.toBeInstanceOf(account.AccountMismatchError);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(account.isStopped()).toBe(true);
  });

  it('callers at once share one refresh; the next one after it goes out again', async () => {
    let answer!: (r: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise<Response>((r) => { answer = r; }));
    const a = mod.refreshSession();
    const b = mod.refreshSession();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    answer(json(200, { success: true }));
    expect(await a).toBe('refreshed');
    expect(await b).toBe('refreshed');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await mod.refreshSession();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("runs under this origin's Web Lock when the browser has one", async () => {
    const held: string[] = [];
    vi.stubGlobal('navigator', {
      locks: {
        request: async (name: string, run: () => Promise<unknown>) => {
          held.push(name);
          return run();
        },
      },
    });
    expect(await mod.refreshSession()).toBe('refreshed');
    expect(held).toEqual([mod.SESSION_REFRESH_LOCK]);
  });

  it('works where there are no Web Locks', async () => {
    vi.stubGlobal('navigator', {});
    expect(await mod.refreshSession()).toBe('refreshed');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
