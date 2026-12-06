// Post-quantum writers: the switch, and the fields a share request gets: the recipient's
// listed X-Wing key, looked up once, handed to keyOps.sealShareKey only when the listing
// names the account the classical box is for.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const apiRequest = vi.fn();
vi.mock('./apiClient', () => ({ apiRequest: (...a: unknown[]) => apiRequest(...a) }));
const sealShareKey = vi.fn();
vi.mock('./keyOps', () => ({ sealShareKey: (...a: unknown[]) => sealShareKey(...a) }));

const { pqSealWritersEnabled, pqSealFieldsFor, forgetListedKemKeys } = await import('./pqWriters');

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

const BOB = '11111111-2222-4333-8444-555555555555';
const ME = '6f1c2a54-3b7e-4d2a-9c11-0a8b7e6d5c4f';
const KEY = new Uint8Array(32).fill(5);

beforeEach(() => {
  vi.clearAllMocks();
  forgetListedKemKeys();
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('location', { hostname: 'note.pingolindev.com' });
  apiRequest.mockResolvedValue({
    success: true,
    data: { users: [{ email: 'bob@example.test', user_id: BOB, kem_public_key: 'kk', kem_key_signature: 'ss' }] },
  });
  sealShareKey.mockResolvedValue({ pqWrappedKeyB64: 'seal', pqWrapSignatureHex: 'sig' });
});

afterEach(() => vi.unstubAllGlobals());

describe('the writers switch', () => {
  it('is on for the dev site, off for the product site, and follows pq-seal-writers', () => {
    expect(pqSealWritersEnabled()).toBe(true);
    vi.stubGlobal('location', { hostname: 'note.pingolin.com' });
    expect(pqSealWritersEnabled()).toBe(false);
    localStorage.setItem('pq-seal-writers', 'true');
    expect(pqSealWritersEnabled()).toBe(true);
  });
});

describe('a share request\'s seal fields', () => {
  it('seal to the listed key of the account the box is for, looked up once', async () => {
    const fields = await pqSealFieldsFor(KEY, 'item-1', 4, { email: 'Bob@example.test', userId: BOB }, ME);
    expect(fields).toEqual({ pq_wrapped_key: 'seal', pq_wrap_signature: 'sig' });
    expect(sealShareKey).toHaveBeenCalledWith({
      contentKey: KEY, itemId: 'item-1', generation: 4, senderUserId: ME, recipientUserId: BOB,
      recipientKemHex: 'kk', kemStatementSignatureHex: 'ss',
    });
    await pqSealFieldsFor(KEY, 'item-2', 4, { email: 'bob@example.test', userId: BOB }, ME);
    expect(apiRequest).toHaveBeenCalledTimes(1);
  });

  it('are none when writers are off, the listing names another account, or nothing seals', async () => {
    vi.stubGlobal('location', { hostname: 'note.pingolin.com' });
    expect(await pqSealFieldsFor(KEY, 'item-1', 4, { email: 'bob@example.test', userId: BOB }, ME)).toEqual({});
    vi.stubGlobal('location', { hostname: 'note.pingolindev.com' });
    expect(await pqSealFieldsFor(KEY, 'item-1', 4, { email: 'bob@example.test', userId: ME }, ME)).toEqual({});
    sealShareKey.mockResolvedValue(null);
    expect(await pqSealFieldsFor(KEY, 'item-1', 4, { email: 'bob@example.test', userId: BOB }, ME)).toEqual({});
  });

  it('take what a caller already looked up, without asking again', async () => {
    const fields = await pqSealFieldsFor(KEY, 'item-1', 5, { email: 'bob@example.test', userId: BOB }, ME,
      { userId: BOB, kemPublicKey: 'k2', kemKeySignature: 's2' });
    expect(fields).toEqual({ pq_wrapped_key: 'seal', pq_wrap_signature: 'sig' });
    expect(apiRequest).not.toHaveBeenCalled();
    expect(sealShareKey.mock.calls[0][0]).toMatchObject({ recipientKemHex: 'k2', kemStatementSignatureHex: 's2' });
  });
});

describe('a share as the seal alone (5b)', () => {
  it('goes alone to an account every Note session of which reads one, and with the box otherwise', async () => {
    apiRequest.mockResolvedValue({
      success: true,
      data: { users: [{ email: 'bob@example.test', user_id: BOB, kem_public_key: 'kk', kem_key_signature: 'ss', pq_reads: 19 }] },
    });
    expect(await pqSealFieldsFor(KEY, 'item-1', 4, { email: 'bob@example.test', userId: BOB }, ME))
      .toEqual({ pq_wrapped_key: 'seal', pq_wrap_signature: 'sig', alone: true });
    forgetListedKemKeys();
    localStorage.setItem('pq-seal-alone-writers', 'false');
    expect(await pqSealFieldsFor(KEY, 'item-1', 4, { email: 'bob@example.test', userId: BOB }, ME))
      .toEqual({ pq_wrapped_key: 'seal', pq_wrap_signature: 'sig' });
    localStorage.removeItem('pq-seal-alone-writers');
    forgetListedKemKeys();
    apiRequest.mockResolvedValue({
      success: true,
      data: { users: [{ email: 'bob@example.test', user_id: BOB, kem_public_key: 'kk', kem_key_signature: 'ss', pq_reads: 3 }] },
    });
    expect(await pqSealFieldsFor(KEY, 'item-1', 4, { email: 'bob@example.test', userId: BOB }, ME))
      .toEqual({ pq_wrapped_key: 'seal', pq_wrap_signature: 'sig' });
  });
});

