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

import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('./apiClient', () => ({ apiRequest: vi.fn() }));

/**
 * The keys an app sealed finished invitations to while the page was not
 * running are folded into the page's pins as a pin it made itself would be: a
 * new contact is pinned; different keys for a pinned one become a conflict,
 * never the app's key.
 */
const ME = '11111111-1111-4111-8111-111111111111';
const BOB = 'b1b2c3d4-0000-4000-8000-000000000010';
const ZOE = 'b1b2c3d4-0000-4000-8000-000000000020';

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

let crypto: typeof import('./crypto');
beforeAll(async () => {
  vi.stubGlobal('sessionStorage', memoryStorage());
  vi.stubGlobal('localStorage', memoryStorage());
  crypto = await import('./crypto');
  crypto.loadPinnedKeysFromStorage(ME);
});

const seal = (user_id: string, k: string, at = 1_731_380_000_000) =>
  ({ user_id, sharing_public_key: k.repeat(64), signing_public_key: k.repeat(64), sealed_at: at });

describe('folding the app\'s seals into the pins', () => {
  it('pins a contact the app sealed to, and saves it', () => {
    expect(crypto.foldShellSeals(ME, [seal(BOB, 'a')])).toBe(true);
    const pin = crypto.getPinnedUserKeys(BOB);
    expect(pin?.sharingPubkeyHex).toBe('a'.repeat(64));
    expect(pin?.conflict).toBeUndefined();
    expect(JSON.parse(localStorage.getItem(`pingolin_note_pinned_keys.${ME}`)!)[BOB].sharingPubkeyHex).toBe('a'.repeat(64));
  });

  it('changes nothing for a seal to the keys already pinned', () => {
    expect(crypto.foldShellSeals(ME, [seal(BOB, 'a')])).toBe(false);
  });

  it('makes a conflict of a seal to other keys than the pin, never the app\'s key', () => {
    expect(crypto.foldShellSeals(ME, [seal(BOB, 'c')])).toBe(true);
    expect(crypto.getPinnedUserKeys(BOB)?.conflict).toBe(true);
    expect(crypto.allowSealToRecipient(BOB, 'c'.repeat(64), 'c'.repeat(64))).toBe(false);
  });

  it('folds nothing for another account (could not: null), or from a seal that is not one (false)', () => {
    expect(crypto.foldShellSeals('22222222-2222-4222-8222-222222222222', [seal(ZOE, 'd')])).toBeNull();
    expect(crypto.foldShellSeals(ME, [
      seal('not-an-id', 'd'),
      { ...seal(ZOE, 'd'), sharing_public_key: 'zz' },
      { ...seal(ZOE, 'd'), signing_public_key: 'd'.repeat(63) },
    ])).toBe(false);
    expect(crypto.getPinnedUserKeys(ZOE)).toBeNull();
  });

  it('could not fold when the folded pins could not be saved: nothing changes, and a later take folds them', () => {
    const failing = vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError'); });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(crypto.foldShellSeals(ME, [seal(ZOE, 'e')])).toBeNull();
      expect(crypto.getPinnedUserKeys(ZOE)).toBeNull();
    } finally {
      failing.mockRestore();
      warn.mockRestore();
    }
    expect(crypto.foldShellSeals(ME, [seal(ZOE, 'e')])).toBe(true);
    expect(crypto.getPinnedUserKeys(ZOE)?.sharingPubkeyHex).toBe('e'.repeat(64));
  });
});
