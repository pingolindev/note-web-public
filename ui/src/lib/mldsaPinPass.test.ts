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

// The contacts' ML-DSA pin pass: asks only about contacts pinned here with no
// ML-DSA key yet, each at most hourly, in batches; takes an answer only for the account asked
// about under that address; reports a changed key and a refusal without failing; a lookup that
// fails waits for the next load.

import { describe, it, expect } from 'vitest';
import { pinContactsMldsaKeys, MLDSA_ASK_INTERVAL_MS, type ContactMlDsaPassDeps, type ListedMlDsaUser } from './mldsaPinPass';
import type { MlDsaPinState } from './crypto';

const BOB = '11111111-2222-4333-8444-555555555555';
const CAROL = 'ca501ca5-0000-4000-8000-00000000ca51';
const DAN = 'da400000-0000-4000-8000-0000000000d4';
const EVE = 'e7e7e7e7-0000-4000-8000-0000000000e7';

const user = (user_id: string, email: string, extra: Partial<ListedMlDsaUser> = {}): ListedMlDsaUser => ({
  email, user_id, sharing_public_key: 'aa'.repeat(32), signing_public_key: 'bb'.repeat(32), kem_public_key: 'cc',
  mldsa_public_key: 'dd', pq_keys_signature: 'ee', pq_keys_mldsa_signature: 'ff', ...extra,
});

function deps(over: Partial<ContactMlDsaPassDeps> & { states?: Record<string, MlDsaPinState | Error>; unpinned?: Set<string>; withKey?: Set<string> } = {}) {
  let t = 1_000_000;
  const lookups: string[][] = [];
  const pins: string[] = [];
  const d: ContactMlDsaPassDeps & { lookups: string[][]; pins: string[]; advance: (ms: number) => void } = {
    lookup: async (emails) => {
      lookups.push(emails);
      return [user(BOB, 'bob@x.test'), user(CAROL, 'carol@x.test'), user(DAN, 'dan@x.test', { mldsa_public_key: undefined }), user(EVE, 'mallory@x.test')];
    },
    batch: 2,
    isPinned: (id) => !over.unpinned?.has(id),
    pinnedKey: (id) => (over.withKey?.has(id) ? 'pinned' : null),
    pin: async (id) => {
      pins.push(id);
      const s = over.states?.[id] ?? 'NewPinning';
      if (s instanceof Error) throw s;
      return s;
    },
    canonical: (id) => (/^[0-9a-f-]{36}$/i.test(id) ? id.toLowerCase() : null),
    now: () => t,
    asked: new Map(),
    ...over,
    lookups, pins, advance: (ms) => { t += ms; },
  };
  return d;
}

describe("the contacts' ML-DSA pin pass", () => {
  it('asks in batches about pinned contacts with no key, and takes only the account asked about under that address', async () => {
    const d = deps({ states: { [CAROL]: 'Matched' } });
    const r = await pinContactsMldsaKeys([
      { userId: BOB, email: 'bob@x.test' }, { userId: CAROL.toUpperCase(), email: 'carol@x.test' },
      { userId: DAN, email: 'dan@x.test' }, { userId: EVE, email: 'eve@x.test' }, { userId: BOB, email: 'bob@x.test' },
    ], d);
    expect(d.lookups).toEqual([['bob@x.test', 'carol@x.test'], ['dan@x.test', 'eve@x.test']]);
    expect(r.pinned).toEqual([BOB]);
    expect(r.matched).toEqual([CAROL]);
    // Dan has no ML-DSA key listed; the answer for Eve names another address.
    expect(d.pins).toEqual([BOB, CAROL]);
  });

  it('asks nothing about the unpinned or those with a key, and each contact at most hourly', async () => {
    const d = deps({ unpinned: new Set([BOB]), withKey: new Set([CAROL]) });
    expect((await pinContactsMldsaKeys([{ userId: BOB, email: 'bob@x.test' }, { userId: CAROL, email: 'carol@x.test' }], d)).asked).toEqual([]);
    expect(d.lookups).toEqual([]);

    const e = deps();
    await pinContactsMldsaKeys([{ userId: BOB, email: 'bob@x.test' }], e);
    expect((await pinContactsMldsaKeys([{ userId: BOB, email: 'bob@x.test' }], e)).asked).toEqual([]);
    e.advance(MLDSA_ASK_INTERVAL_MS);
    expect((await pinContactsMldsaKeys([{ userId: BOB, email: 'bob@x.test' }], e)).asked).toEqual([BOB]);
  });

  it('reports a changed key and a refusal, and a lookup that fails waits', async () => {
    const d = deps({ states: { [BOB]: 'Changed', [CAROL]: new Error('does not verify') } });
    const r = await pinContactsMldsaKeys([{ userId: BOB, email: 'bob@x.test' }, { userId: CAROL, email: 'carol@x.test' }], d);
    expect(r.changed).toEqual([BOB]);
    expect(r.refused).toEqual([CAROL]);
    const offline = deps({ lookup: async () => { throw new Error('offline'); } });
    const o = await pinContactsMldsaKeys([{ userId: BOB, email: 'bob@x.test' }], offline);
    expect(o.asked).toEqual([BOB]);
    expect(o.pinned).toEqual([]);
  });
});

// The same pass keeps contacts' post-quantum-only
// statements. The inbox's word is the reason to ask; the statement is kept only through `keep`
// (crypto keepContactPqOnly), after the contact's ML-DSA key is pinned; a contact with a
// statement kept, or with an entry that does not read, is not asked about.
describe('the pass keeps post-quantum-only statements', () => {
  const said = { pq_only_signature: '51', pq_only_mldsa_signature: '52' };

  function keeping(over: { kept?: Record<string, 'kept' | 'none' | 'unreadable'>; outcomes?: Record<string, string | Error>; withKey?: Set<string>;
    list?: ListedMlDsaUser[] } = {}) {
    const keeps: Array<{ id: string; pinnedThen: boolean; served: { signatureHex: string; mldsaSignatureHex: string } }> = [];
    const withKey = new Set(over.withKey ?? []);
    const d = deps({
      batch: 10,
      pinnedKey: (id) => (withKey.has(id) ? 'pinned' : null),
      lookup: async (emails) => {
        d.lookups.push(emails);
        return over.list ?? [user(BOB, 'bob@x.test', said), user(CAROL, 'carol@x.test'), user(DAN, 'dan@x.test', said)];
      },
      kept: (id) => over.kept?.[id] ?? 'none',
      keep: async (id, served) => {
        keeps.push({ id, pinnedThen: withKey.has(id), served });
        const outcome = over.outcomes?.[id] ?? 'kept';
        if (outcome instanceof Error) throw outcome;
        return outcome;
      },
    });
    const pin = d.pin;
    d.pin = async (id, served) => { const state = await pin(id, served); withKey.add(id); return state; };
    return Object.assign(d, { keeps });
  }
  const contact = (userId: string, email: string, saidPqOnly = false) => ({ userId, email, saidPqOnly });

  it('asks about a contact the inbox named with nothing kept, even with their ML-DSA key pinned, and keeps what verifies', async () => {
    const d = keeping({ withKey: new Set([BOB, CAROL]) });
    const r = await pinContactsMldsaKeys([contact(BOB, 'bob@x.test', true), contact(CAROL, 'carol@x.test')], d);
    expect(d.lookups).toEqual([['bob@x.test']]);
    expect(d.keeps).toEqual([{ id: BOB, pinnedThen: true, served: { signatureHex: '51', mldsaSignatureHex: '52' } }]);
    expect(r.keptOnly).toEqual([BOB]);
    expect(d.pins, 'nobody needed pinning').toEqual([]);
  });

  it('does not ask for a contact whose statement is kept or whose entry does not read, nor for one the inbox did not name', async () => {
    for (const state of ['kept', 'unreadable'] as const) {
      const d = keeping({ withKey: new Set([BOB]), kept: { [BOB]: state } });
      expect((await pinContactsMldsaKeys([contact(BOB, 'bob@x.test', true)], d)).asked, state).toEqual([]);
      expect(d.keeps).toEqual([]);
    }
    const d = keeping({ withKey: new Set([BOB]) });
    expect((await pinContactsMldsaKeys([contact(BOB, 'bob@x.test', false)], d)).asked).toEqual([]);
    expect(d.lookups).toEqual([]);
  });

  it('keeps only after the pin: a contact whose ML-DSA key is pinned on this pass is kept on the same pass', async () => {
    const d = keeping();
    const r = await pinContactsMldsaKeys([contact(BOB, 'bob@x.test', true)], d);
    expect(r.pinned).toEqual([BOB]);
    expect(d.keeps).toHaveLength(1);
    expect(d.keeps[0], 'the pin came first').toMatchObject({ id: BOB, pinnedThen: true });
    expect(r.keptOnly).toEqual([BOB]);
  });

  it('keeps a statement that comes with a key lookup the inbox did not name, and nothing with one signature', async () => {
    // Dan is asked about for his key; his statement comes with the answer and is kept too.
    const d = keeping({ list: [user(DAN, 'dan@x.test', said), user(BOB, 'bob@x.test', { pq_only_signature: '51' })] });
    const r = await pinContactsMldsaKeys([contact(DAN, 'dan@x.test'), contact(BOB, 'bob@x.test')], d);
    expect(d.keeps.map((k) => k.id)).toEqual([DAN]);
    expect(r.keptOnly).toEqual([DAN]);
  });

  it('reports a statement that was not kept without failing, and asks again only after the hour', async () => {
    const d = keeping({ withKey: new Set([BOB, DAN]), outcomes: { [BOB]: 'not-verified', [DAN]: new Error('storage') } });
    const both = [contact(BOB, 'bob@x.test', true), contact(DAN, 'dan@x.test', true)];
    const r = await pinContactsMldsaKeys(both, d);
    expect(r.keptOnly).toEqual([]);
    expect(r.notKept).toEqual([{ userId: BOB, outcome: 'not-verified' }, { userId: DAN, outcome: 'error' }]);
    expect((await pinContactsMldsaKeys(both, d)).asked).toEqual([]);
    d.advance(MLDSA_ASK_INTERVAL_MS);
    expect((await pinContactsMldsaKeys(both, d)).asked).toEqual([BOB, DAN]);
  });

  it('without the keep functions the pass is the key pass it was', async () => {
    const d = deps({ withKey: new Set([BOB]) });
    const r = await pinContactsMldsaKeys([contact(BOB, 'bob@x.test', true)], d);
    expect(r).toMatchObject({ asked: [], keptOnly: [], notKept: [] });
  });
});
