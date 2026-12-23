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

// Post-quantum: the inbox checks a share's X-Wing seal beside the classical box, only
// where the classical wrap verified against a pin and under that pinned key. A seal
// holding another key refuses the share like a bad signature; one set aside leaves the
// classical box standing; a share from an unpinned sender is not checked at all (there is
// no pinned key to check it under).

const apiRequest = vi.fn();
vi.mock('../lib/apiClient', () => ({ apiRequest: (...a: unknown[]) => apiRequest(...a) }));

const getPinnedUserKeys = vi.fn();
const unwrapContentKeyFromSender = vi.fn();
const decryptWithContentKey = vi.fn();
const verifyNoteShareWrapGen = vi.fn();
const checkNoteShareXWingSeal = vi.fn();
const openNoteShareXWingSeal = vi.fn();
let holdsRoot = false;
vi.mock('../lib/crypto', () => ({
  hasPqRoot: () => holdsRoot,
  openNoteShareXWingSeal: (...a: unknown[]) => openNoteShareXWingSeal(...a),
  getPinnedUserKeys: (...a: unknown[]) => getPinnedUserKeys(...a),
  pinUserKeys: vi.fn(),
  unwrapContentKeyFromSender: (...a: unknown[]) => unwrapContentKeyFromSender(...a),
  decryptWithContentKey: (...a: unknown[]) => decryptWithContentKey(...a),
  verifyNoteShareWrapGen: (...a: unknown[]) => verifyNoteShareWrapGen(...a),
  checkNoteShareXWingSeal: (...a: unknown[]) => checkNoteShareXWingSeal(...a),
  approveUserKeyChange: vi.fn(),
  computeSafetyNumber: vi.fn(),
}));

vi.mock('./auth', () => ({ authStore: { user: () => ({ id: ME }) } }));
vi.mock('./notes', () => ({ extrasFrom: () => ({}) }));

const ME = '11111111-1111-4111-8111-111111111111';
const SENDER = '22222222-2222-4222-8222-222222222222';
const ITEM = 'bbbbbbbb-0000-4000-8000-00000000000b';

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

const { sharesInboxStore } = await import('./sharesInbox');

function share(over: Record<string, unknown> = {}) {
  return {
    share_id: 'aaaaaaaa-0000-4000-8000-00000000000a',
    item_id: ITEM,
    owner_id: SENDER,
    permission: 'edit',
    wrapped_key: 'd3JhcHBlZA==',
    sharer_public_key: 'aa'.repeat(32),
    owner_email: 'sender@example.com',
    wrap_signature: 'cc'.repeat(64),
    pq_wrapped_key: 'c2VhbA==',
    pq_wrap_signature: 'dd'.repeat(64),
    content_key_generation: 4,
    encrypted_content: 'Y2lwaGVy',
    content_nonce: 'bm9uY2U=',
    updated_at: '2026-12-03T01:19:44.000Z',
    created_at: '2026-12-03T01:19:44.000Z',
    ...over,
  };
}

function serve(rows: unknown[]) {
  apiRequest.mockImplementation((url: string) => {
    if (url === '/api/v1/shares/inbox?page_info=true' || url === '/api/v1/shares/inbox?page_info=true&seal_alone=1') {
      return Promise.resolve({ success: true, data: rows });
    }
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
  getPinnedUserKeys.mockReturnValue({ sharingPubkeyHex: 'aa'.repeat(32), signingPubkeyHex: 'bb'.repeat(32) });
  unwrapContentKeyFromSender.mockReturnValue(new Uint8Array(32).fill(7));
  decryptWithContentKey.mockReturnValue(JSON.stringify({ title: 'Hi', body: 'there' }));
  verifyNoteShareWrapGen.mockReturnValue({ verified: true, effectiveGeneration: 4 });
  holdsRoot = false;
});

describe('a share with an X-Wing seal beside its classical box', () => {
  it('is checked under the pinned key, with the share\'s own identifiers and the classical key', async () => {
    checkNoteShareXWingSeal.mockReturnValue('same');
    serve([share()]);
    await sharesInboxStore.load();

    expect(checkNoteShareXWingSeal).toHaveBeenCalledTimes(1);
    const [params, key] = checkNoteShareXWingSeal.mock.calls[0] as [Record<string, unknown>, Uint8Array];
    expect(params).toEqual({
      sealB64: 'c2VhbA==', signatureHex: 'dd'.repeat(64), signerHex: 'bb'.repeat(32),
      senderUserId: SENDER, recipientUserId: ME, itemId: ITEM, generation: 4,
    });
    expect(key).toEqual(new Uint8Array(32).fill(7));
    expect(sharesInboxStore.shares()[0].wrapTrust).toBe('verified');
    expect(sharesInboxStore.shares()[0].note?.title).toBe('Hi');
  });

  it('holding another key is refused, as for a bad signature', async () => {
    checkNoteShareXWingSeal.mockReturnValue('another');
    serve([share()]);
    await sharesInboxStore.load();

    // Not shown as a note; surfaced with the shares that could not be confirmed.
    expect(sharesInboxStore.shares()).toHaveLength(0);
    const [blocked] = sharesInboxStore.blockedShares();
    expect(blocked.wrapTrust).toBe('invalid');
    expect(decryptWithContentKey).not.toHaveBeenCalled();
  });

  it('set aside leaves the classical box standing', async () => {
    checkNoteShareXWingSeal.mockReturnValue('aside');
    serve([share()]);
    await sharesInboxStore.load();

    expect(sharesInboxStore.shares()[0].wrapTrust).toBe('verified');
    expect(sharesInboxStore.shares()[0].note?.title).toBe('Hi');
  });

  it('is not checked for a sender with no pin yet, nor without a seal', async () => {
    getPinnedUserKeys.mockReturnValue(null);
    serve([share()]);
    await sharesInboxStore.load();
    expect(sharesInboxStore.shares()[0].wrapTrust).toBe('unverified');

    getPinnedUserKeys.mockReturnValue({ sharingPubkeyHex: 'aa'.repeat(32), signingPubkeyHex: 'bb'.repeat(32) });
    serve([share({ pq_wrapped_key: null, pq_wrap_signature: null })]);
    await sharesInboxStore.load();
    expect(sharesInboxStore.shares()[0].wrapTrust).toBe('verified');
    expect(checkNoteShareXWingSeal).not.toHaveBeenCalled();
  });
});

describe('a share whose key is a seal alone (5b)', () => {
  const alone = () => share({ wrapped_key: null, wrap_signature: null });

  it('is asked for with the root, and opened from the seal under the pinned key', async () => {
    holdsRoot = true;
    openNoteShareXWingSeal.mockReturnValue(new Uint8Array(32).fill(7));
    serve([alone()]);
    await sharesInboxStore.load();

    expect(apiRequest.mock.calls.some(([url]) => url === '/api/v1/shares/inbox?page_info=true&seal_alone=1')).toBe(true);
    expect(openNoteShareXWingSeal).toHaveBeenCalledWith({
      sealB64: 'c2VhbA==', signatureHex: 'dd'.repeat(64), signerHex: 'bb'.repeat(32),
      senderUserId: SENDER, recipientUserId: ME, itemId: ITEM, generation: 4,
    });
    expect(unwrapContentKeyFromSender).not.toHaveBeenCalled();
    expect(sharesInboxStore.shares()[0].wrapTrust).toBe('verified');
    expect(sharesInboxStore.shares()[0].note?.title).toBe('Hi');
  });

  it('from a pinned sender that does not open is refused, as for a bad signature', async () => {
    holdsRoot = true;
    openNoteShareXWingSeal.mockReturnValue(null);
    serve([alone()]);
    await sharesInboxStore.load();
    expect(sharesInboxStore.shares()).toHaveLength(0);
    expect(sharesInboxStore.blockedShares()[0].wrapTrust).toBe('invalid');
  });

  it('is not asked for without the root', async () => {
    serve([share()]);
    await sharesInboxStore.load();
    expect(apiRequest.mock.calls.some(([url]) => String(url).includes('seal_alone'))).toBe(false);
  });
});

