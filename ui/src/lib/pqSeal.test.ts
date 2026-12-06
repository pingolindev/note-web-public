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

import { describe, it, expect, beforeAll } from 'vitest';
import sodiumInit from 'libsodium-wrappers';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  accountKemKeyStatement, derivePqRoot, deriveXWingSeed, openFromXWing, sealToXWing, xwingPublicKey,
  noteContentKeyAad, noteShareXWingSignatureDigest, NOTE_CONTENT_KEY_XWING_CONTEXT, DOMAIN_NOTE_SHARE_INVITE_XWING,
} from './pqSeal';

/**
 * The X-Wing seal against pingolin-crypto's vectors (tests/data/xwing-vectors.json,
 * copied here unchanged and pinned by sha256): Note web must make and open
 * exactly the bytes the SDK and the servers do.
 */

const VECTORS = join(__dirname, 'testdata', 'xwing-vectors.json');
const VECTORS_SHA256 = '979ae405118456ba4a959d1535bbc5495ead98931b2d9a9e11a29dc60bde1692';

type Case = Record<string, string>;
let sodium: typeof sodiumInit;
let v: { kem: Case[]; seal: Case[]; account: Case[]; kem_key_statements: Case[] };
const hex = (s: string) => Uint8Array.from(Buffer.from(s, 'hex'));
const toHex = (b: Uint8Array) => Buffer.from(b).toString('hex');

beforeAll(async () => {
  const bytes = readFileSync(VECTORS);
  expect(createHash('sha256').update(bytes).digest('hex')).toBe(VECTORS_SHA256);
  v = JSON.parse(bytes.toString('utf8'));
  await sodiumInit.ready;
  sodium = sodiumInit;
});

describe('X-Wing seal (post-quantum)', () => {
  it('expands each seed to the pinned public key', () => {
    for (const c of [...v.kem, ...v.seal]) expect(toHex(xwingPublicKey(sodium, hex(c.seed)))).toBe(c.pk);
  });

  it('makes and opens the pinned seals', () => {
    for (const c of v.seal) {
      const sealed = sealToXWing(sodium, hex(c.pk), hex(c.payload), c.context, hex(c.aad), {
        encapsulationRandomness: hex(c.eseed), nonce: hex(c.nonce),
      });
      expect(toHex(sealed)).toBe(c.sealed);
      expect(toHex(openFromXWing(sodium, hex(c.seed), hex(c.sealed), c.context, hex(c.aad))!)).toBe(c.payload);
      expect(openFromXWing(sodium, hex(c.seed), hex(c.sealed), 'pingolin.wrong.xwing.v1', hex(c.aad))).toBeNull();
    }
  });

  it('opens a fresh seal and refuses a changed byte', () => {
    const c = v.seal[0];
    const sealed = sealToXWing(sodium, hex(c.pk), hex(c.payload), c.context, hex(c.aad));
    expect(toHex(openFromXWing(sodium, hex(c.seed), sealed, c.context, hex(c.aad))!)).toBe(c.payload);
    for (const i of [0, 600, 1121, sealed.length - 1]) {
      const bad = sealed.slice();
      bad[i] ^= 1;
      expect(openFromXWing(sodium, hex(c.seed), bad, c.context, hex(c.aad))).toBeNull();
    }
  });

  it('derives the account root, seed and key from the master key', () => {
    for (const c of v.account) {
      const root = derivePqRoot(hex(c.master_key));
      expect(toHex(root)).toBe(c.pq_root);
      const seed = deriveXWingSeed(root);
      expect(toHex(seed)).toBe(c.seed);
      expect(toHex(xwingPublicKey(sodium, seed))).toBe(c.pk);
    }
  });

  it('builds the statement the account signs, and its signature verifies', () => {
    for (const c of v.kem_key_statements) {
      const id = c.user_id.replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, '$1-$2-$3-$4-$5');
      const statement = accountKemKeyStatement(id, hex(c.sharing_pk), hex(c.kem_pk));
      expect(createHash('sha256').update(statement).digest('hex')).toBe(c.statement_sha256);
      expect(sodium.crypto_sign_verify_detached(hex(c.signature), statement, hex(c.signing_pk))).toBe(true);
    }
  });
});

/**
 * A share's content key sealed to an X-Wing key, against pingolin-crypto's vectors
 * (tests/data/xwing-note-share-vectors.json, copied unchanged and pinned by sha256).
 */
describe('Note share seals (post-quantum)', () => {
  const NOTE_VECTORS = join(__dirname, 'testdata', 'xwing-note-share-vectors.json');
  const NOTE_VECTORS_SHA256 = 'd9efa6c1acb8096ca41c892c8d1a6cdf5f3c42f6de6aa5e6dabb7c4932bcffb4';
  type NoteCase = Record<string, string | number>;
  let cases: NoteCase[];

  beforeAll(() => {
    const bytes = readFileSync(NOTE_VECTORS);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(NOTE_VECTORS_SHA256);
    cases = JSON.parse(bytes.toString('utf8')).cases;
    expect(cases.length).toBeGreaterThan(0);
  });

  it('makes, opens and signs exactly as the Rust reference', () => {
    for (const c of cases) {
      const s = (k: string) => String(c[k]);
      expect(s('context')).toBe(NOTE_CONTENT_KEY_XWING_CONTEXT);
      expect(s('domain')).toBe(DOMAIN_NOTE_SHARE_INVITE_XWING);
      const kem = xwingPublicKey(sodium, hex(s('seed')));
      expect(toHex(kem)).toBe(s('kem_pk'));
      const aad = noteContentKeyAad(hex(s('item_id')), Number(c.generation), hex(s('recipient')));
      expect(toHex(aad)).toBe(s('aad'));
      const sealed = sealToXWing(sodium, kem, hex(s('content_key')), NOTE_CONTENT_KEY_XWING_CONTEXT, aad, {
        encapsulationRandomness: hex(s('eseed')), nonce: hex(s('nonce')),
      });
      expect(toHex(sealed)).toBe(s('seal'));
      expect(toHex(openFromXWing(sodium, hex(s('seed')), sealed, NOTE_CONTENT_KEY_XWING_CONTEXT, aad)!)).toBe(s('content_key'));
      const digest = noteShareXWingSignatureDigest(
        hex(s('sender')), hex(s('recipient')), hex(s('item_id')), Number(c.generation), sealed, kem,
      );
      expect(toHex(digest)).toBe(s('digest'));
      expect(sodium.crypto_sign_verify_detached(hex(s('signature')), digest, hex(s('signing_pk')))).toBe(true);
    }
  });
});
