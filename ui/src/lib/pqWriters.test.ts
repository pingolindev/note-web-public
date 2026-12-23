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

// Post-quantum writers: the switch, and the fields a share request gets: the recipient's listed
// X-Wing key, looked up once, handed to keyOps.sealShareKey only when the listing names the
// account the classical box is for.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const apiRequest = vi.fn();
vi.mock('./apiClient', () => ({ apiRequest: (...a: unknown[]) => apiRequest(...a) }));
const sealShareKey = vi.fn();
vi.mock('./keyOps', () => ({ sealShareKey: (...a: unknown[]) => sealShareKey(...a) }));
// What this browser has kept of post-quantum-only statements: nothing, unless a test says so.
const contactHeld = vi.fn((_userId: string) => false);
const ownHeld = vi.fn((_userId: string) => false);
vi.mock('./crypto', async (original) => ({
  ...(await original<typeof import('./crypto')>()),
  contactHeldToSeals: (userId: string) => contactHeld(userId),
  ownHeldToPairs: (userId: string) => ownHeld(userId),
}));

const { pqSealWritersEnabled, pqSealFieldsFor, forgetListedKemKeys, ruledShareSeal } = await import('./pqWriters');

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
  contactHeld.mockReturnValue(false);
  ownHeld.mockReturnValue(false);
});

afterEach(() => vi.unstubAllGlobals());

describe('the writers switch', () => {
  it('is on for the product site and the dev site alike, and off where pq-seal-writers says false', () => {
    expect(pqSealWritersEnabled()).toBe(true);
    vi.stubGlobal('location', { hostname: 'note.pingolin.com' });
    expect(pqSealWritersEnabled()).toBe(true);
    localStorage.setItem('pq-seal-writers', 'false');
    expect(pqSealWritersEnabled()).toBe(false);
    localStorage.removeItem('pq-seal-writers');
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
    localStorage.setItem('pq-seal-writers', 'false');
    expect(await pqSealFieldsFor(KEY, 'item-1', 4, { email: 'bob@example.test', userId: BOB }, ME)).toEqual({});
    localStorage.removeItem('pq-seal-writers');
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

// The writers' rule: which copies of a share key may go to whom.
describe('a share for an account that is post-quantum only', () => {
  const sealed = { pqWrappedKeyB64: 'seal', pqWrapSignatureHex: 'sig' };
  const paired = { ...sealed, pqWrapSignatureMldsaHex: 'half' };
  const fields = { pq_wrapped_key: 'seal', pq_wrap_signature: 'sig' };
  const nobody = { alone: false, recipientHeld: false, senderHeld: false };

  it('the rule: rule 5 as before, the seal alone or no copy to a recipient held to seals, only paired seals from a sender held to pairs', () => {
    expect(ruledShareSeal(sealed, nobody)).toEqual(fields);
    expect(ruledShareSeal(sealed, { ...nobody, alone: true })).toEqual({ ...fields, alone: true });
    expect(ruledShareSeal(null, { ...nobody, alone: true })).toEqual({});
    // Held to seals: alone whatever readiness said, and no copy at all without a seal.
    expect(ruledShareSeal(sealed, { ...nobody, recipientHeld: true })).toEqual({ ...fields, alone: true });
    expect(ruledShareSeal(null, { ...nobody, recipientHeld: true })).toEqual({ none: true });
    expect(ruledShareSeal(null, { alone: true, recipientHeld: true, senderHeld: false })).toEqual({ none: true });
    // Held to pairs: a seal with one half is left out; the box still goes to someone not held to seals.
    expect(ruledShareSeal(paired, { ...nobody, senderHeld: true })).toEqual({ ...fields, pq_wrap_signature_mldsa: 'half' });
    expect(ruledShareSeal(sealed, { ...nobody, senderHeld: true })).toEqual({});
    expect(ruledShareSeal(sealed, { alone: true, recipientHeld: false, senderHeld: true })).toEqual({});
    expect(ruledShareSeal(sealed, { alone: false, recipientHeld: true, senderHeld: true })).toEqual({ none: true });
    expect(ruledShareSeal(paired, { alone: false, recipientHeld: true, senderHeld: true }))
      .toEqual({ ...fields, pq_wrap_signature_mldsa: 'half', alone: true });
  });

  it('goes as the seal alone on the directory\'s word, whatever readiness and this browser\'s switch say', async () => {
    apiRequest.mockResolvedValue({
      success: true,
      data: { users: [{ email: 'bob@example.test', user_id: BOB, kem_public_key: 'kk', kem_key_signature: 'ss', pq_reads: 3, pq_only: true }] },
    });
    expect(await pqSealFieldsFor(KEY, 'item-1', 4, { email: 'bob@example.test', userId: BOB }, ME)).toEqual({ ...fields, alone: true });
    forgetListedKemKeys();
    localStorage.setItem('pq-seal-writers', 'false');
    localStorage.setItem('pq-seal-alone-writers', 'false');
    expect(await pqSealFieldsFor(KEY, 'item-1', 4, { email: 'bob@example.test', userId: BOB }, ME)).toEqual({ ...fields, alone: true });
  });

  // The servers' switch holds both ends and tells a writer per recipient. The directory's
  // `no_classical_copy` is read as its `pq_only` is: whether the statement is theirs or
  // this account's own, no classical copy.
  it("goes as the seal alone when the directory says a classical copy would be refused from this account", async () => {
    apiRequest.mockResolvedValue({
      success: true,
      data: { users: [{ email: 'bob@example.test', user_id: BOB, kem_public_key: 'kk', kem_key_signature: 'ss', pq_reads: 3, no_classical_copy: true }] },
    });
    expect(await pqSealFieldsFor(KEY, 'item-1', 4, { email: 'bob@example.test', userId: BOB }, ME)).toEqual({ ...fields, alone: true });
    // And with no seal to send there is no share, never a classical one.
    forgetListedKemKeys();
    sealShareKey.mockResolvedValue(null);
    expect(await pqSealFieldsFor(KEY, 'item-1', 4, { email: 'bob@example.test', userId: BOB }, ME)).toEqual({ none: true });
  });

  it('an account held to pairs asks the directory afresh: a row from before its statement would send a copy the server no longer takes', async () => {
    sealShareKey.mockResolvedValue(paired);
    // Looked up before: nothing refused, so the seal goes beside the classical box.
    expect(await pqSealFieldsFor(KEY, 'item-1', 4, { email: 'bob@example.test', userId: BOB }, ME))
      .toEqual({ ...fields, pq_wrap_signature_mldsa: 'half' });
    expect(apiRequest).toHaveBeenCalledTimes(1);
    // Not held: the kept row answers, within its ten minutes.
    await pqSealFieldsFor(KEY, 'item-1', 4, { email: 'bob@example.test', userId: BOB }, ME);
    expect(apiRequest).toHaveBeenCalledTimes(1);
    // Held: asked again, and the answer now says no classical copy.
    ownHeld.mockReturnValue(true);
    apiRequest.mockResolvedValue({
      success: true,
      data: { users: [{ email: 'bob@example.test', user_id: BOB, kem_public_key: 'kk', kem_key_signature: 'ss', no_classical_copy: true }] },
    });
    expect(await pqSealFieldsFor(KEY, 'item-1', 4, { email: 'bob@example.test', userId: BOB }, ME))
      .toEqual({ ...fields, pq_wrap_signature_mldsa: 'half', alone: true });
    expect(apiRequest).toHaveBeenCalledTimes(2);
  });

  it('goes as the seal alone by what is kept here, though the directory says nothing of it', async () => {
    contactHeld.mockImplementation((userId) => userId === BOB);
    expect(await pqSealFieldsFor(KEY, 'item-1', 4, { email: 'bob@example.test', userId: BOB }, ME)).toEqual({ ...fields, alone: true });
    expect(contactHeld).toHaveBeenCalledWith(BOB);
  });

  it('is not made at all when no seal can be: never the box in its place', async () => {
    contactHeld.mockReturnValue(true);
    // Nothing seals (no key listed, or the statement does not verify).
    sealShareKey.mockResolvedValue(null);
    expect(await pqSealFieldsFor(KEY, 'item-1', 4, { email: 'bob@example.test', userId: BOB }, ME)).toEqual({ none: true });
    // The directory cannot be asked.
    forgetListedKemKeys();
    apiRequest.mockRejectedValue(new Error('offline'));
    expect(await pqSealFieldsFor(KEY, 'item-1', 4, { email: 'bob@example.test', userId: BOB }, ME)).toEqual({ none: true });
    // The listing names another account than the one the box is for.
    forgetListedKemKeys();
    apiRequest.mockResolvedValue({ success: true, data: { users: [{ email: 'bob@example.test', user_id: ME, kem_public_key: 'kk', kem_key_signature: 'ss' }] } });
    expect(await pqSealFieldsFor(KEY, 'item-1', 4, { email: 'bob@example.test', userId: BOB }, ME)).toEqual({ none: true });
    // The same three for someone who is not held: the box goes alone, as before.
    contactHeld.mockReturnValue(false);
    expect(await pqSealFieldsFor(KEY, 'item-1', 4, { email: 'bob@example.test', userId: BOB }, ME)).toEqual({});
  });

  it('once this account is held to pairs its seal goes only with both halves', async () => {
    ownHeld.mockImplementation((userId) => userId === ME);
    // The ML-DSA half could not be made: the seal is left out and the box goes alone.
    expect(await pqSealFieldsFor(KEY, 'item-1', 4, { email: 'bob@example.test', userId: BOB }, ME)).toEqual({});
    forgetListedKemKeys();
    sealShareKey.mockResolvedValue(paired);
    expect(await pqSealFieldsFor(KEY, 'item-1', 4, { email: 'bob@example.test', userId: BOB }, ME))
      .toEqual({ ...fields, pq_wrap_signature_mldsa: 'half' });
  });

  it('every caller stops on "none": read from the sources', async () => {
    const { readFileSync } = await import('node:fs');
    const utils = readFileSync(new URL('./shareUtils.ts', import.meta.url), 'utf8');
    expect(utils.match(/const \{ alone, none, \.\.\.(pqFields|seal) \} = /g)?.length).toBe(2);
    expect(utils.match(/if \(none\) \{/g)?.length).toBe(2);
    const panel = readFileSync(new URL('../components/SharePanel.tsx', import.meta.url), 'utf8');
    expect(panel).toContain('if (pqFields.none) {');
    for (const source of [utils, panel]) expect(source.match(/await pqSealFieldsFor\(/g)?.length).toBeGreaterThan(0);
    const callers = (utils.match(/await pqSealFieldsFor\(/g)?.length ?? 0) + (panel.match(/await pqSealFieldsFor\(/g)?.length ?? 0);
    expect(callers).toBe(3);
  });
});
