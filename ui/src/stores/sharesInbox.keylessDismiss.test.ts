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


import { describe, it, expect, vi, beforeEach } from 'vitest';

// A share shared before this account existed has no key. Dismissing its
// notice is undone by the server when the sender's Note finishes the
// share (a first key lifts it), and the share is then new to the reader: it
// must come back on this page too, without a reload.

const apiRequest = vi.fn();
vi.mock('../lib/apiClient', () => ({ apiRequest: (...a: unknown[]) => apiRequest(...a) }));

const getPinnedUserKeys = vi.fn();
const pinUserKeys = vi.fn();
const unwrapContentKeyFromSender = vi.fn();
const decryptWithContentKey = vi.fn();
const verifyNoteShareWrapGen = vi.fn();
vi.mock('../lib/crypto', () => ({
  getPinnedUserKeys: (...a: unknown[]) => getPinnedUserKeys(...a),
  pinUserKeys: (...a: unknown[]) => pinUserKeys(...a),
  unwrapContentKeyFromSender: (...a: unknown[]) => unwrapContentKeyFromSender(...a),
  decryptWithContentKey: (...a: unknown[]) => decryptWithContentKey(...a),
  verifyNoteShareWrapGen: (...a: unknown[]) => verifyNoteShareWrapGen(...a),
  approveUserKeyChange: vi.fn(),
  computeSafetyNumber: vi.fn(),
}));

vi.mock('./auth', () => ({ authStore: { user: () => ({ id: ME }) } }));
vi.mock('./notes', () => ({ extrasFrom: () => ({}) }));

const ME = '11111111-1111-4111-8111-111111111111';
const SENDER = '22222222-2222-4222-8222-222222222222';
const OWN = 'bbbbbbbb-0000-4000-8000-00000000000b';
const THEIRS = 'cccccccc-0000-4000-8000-00000000000c';

/** This account's floors and item owners live in its per-account storage:
 * the tab's account is confirmed, over an in-memory storage. */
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
const local = memoryStorage();
vi.stubGlobal('localStorage', local);
(await import('../lib/account')).setTabAccount(ME);

const { sharesInboxStore, INBOX_PAGE_LIMIT, INBOX_MAX_PAGES, KEY_LOOKUP_MAX } = await import('./sharesInbox');
const { registerOwnNoteCheck, registerOwnNotebookCheck } = await import('../lib/ownNotes');

function share(over: Record<string, unknown> = {}) {
  return {
    share_id: 'aaaaaaaa-0000-4000-8000-00000000000a',
    item_id: OWN,
    owner_id: SENDER,
    permission: 'edit',
    wrapped_key: 'd3JhcHBlZA==',
    sharer_public_key: 'aa'.repeat(32),
    owner_email: 'sender@example.com',
    wrap_signature: null,
    content_key_generation: 1,
    encrypted_content: 'Y2lwaGVy',
    content_nonce: 'bm9uY2U=',
    updated_at: '2026-08-19T01:19:44.000Z',
    created_at: '2026-08-19T01:19:44.000Z',
    ...over,
  };
}

function serve(rows: unknown[]) {
  apiRequest.mockImplementation((url: string) => {
    if (url === '/api/v1/shares/inbox?page_info=true') return Promise.resolve({ success: true, data: rows });
    if (url === '/api/v1/users/public-keys') {
      return Promise.resolve({
        success: true,
        data: { users: [{ email: 'sender@example.com', user_id: SENDER, sharing_public_key: 'aa'.repeat(32), signing_public_key: 'bb'.repeat(32) }] },
      });
    }
    return Promise.resolve({ success: false });
  });
}

beforeEach(() => {
  local.clear();
  vi.clearAllMocks();
  getPinnedUserKeys.mockReturnValue(null);
  unwrapContentKeyFromSender.mockReturnValue(new Uint8Array(32).fill(7));
  decryptWithContentKey.mockReturnValue(JSON.stringify({ title: 'Theirs', body: 'text' }));
  verifyNoteShareWrapGen.mockReturnValue({ verified: true, effectiveGeneration: 1 });
  // OWN is a note this browser opened with its own vault; THEIRS is not.
  registerOwnNoteCheck((id) => id.toLowerCase() === OWN);
  registerOwnNotebookCheck(() => false);
});

const S = 'aaaaaaaa-0000-4000-8000-0000000000e1';

function serveWithDismiss(rows: unknown[]) {
  serve(rows);
  const answer = apiRequest.getMockImplementation()!;
  apiRequest.mockImplementation((url: string, ...rest: unknown[]) =>
    url.startsWith('/api/v1/shares/inbox/') && url.includes('/dismiss')
      ? Promise.resolve({ success: true })
      : answer(url, ...rest));
}

const listed = () => [
  ...sharesInboxStore.shares().map((s) => s.shareId),
  ...sharesInboxStore.blockedShares().map((s) => s.shareId),
];

describe('a share dismissed while it had no key', () => {
  it('stays away through an answer that still has no key, and comes back with its key', async () => {
    serveWithDismiss([share({ share_id: S, item_id: THEIRS, wrapped_key: null })]);
    await sharesInboxStore.load();
    expect(sharesInboxStore.blockedShares().map((s) => [s.shareId, s.wrapTrust])).toEqual([[S, 'no-key']]);

    expect(await sharesInboxStore.dismiss(S)).toBe(true);
    expect(listed()).not.toContain(S);

    // An older answer (a replica behind the dismissal), still keyless: away.
    await sharesInboxStore.load();
    expect(listed()).not.toContain(S);

    // The sender's Note finished it: the same row, now with its key.
    serveWithDismiss([share({ share_id: S, item_id: THEIRS })]);
    await sharesInboxStore.load();
    expect(sharesInboxStore.shares().map((s) => s.shareId)).toContain(S);
  });

  it('a share dismissed WITH its key stays away when an older answer still names it', async () => {
    const K = 'aaaaaaaa-0000-4000-8000-0000000000e2';
    serveWithDismiss([share({ share_id: K, item_id: THEIRS })]);
    await sharesInboxStore.load();
    expect(sharesInboxStore.shares().map((s) => s.shareId)).toContain(K);
    expect(await sharesInboxStore.dismiss(K)).toBe(true);
    await sharesInboxStore.load();
    expect(listed()).not.toContain(K);
  });
});
