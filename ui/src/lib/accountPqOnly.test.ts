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

import { describe, it, expect } from 'vitest';
import { accountPqOnlyServed, noteAccountPqOnly } from './accountPqOnly';

// What /auth/me said about this account's own post-quantum-only statement for Note: only a
// statement with both signatures is handed on to the check that verifies and keeps it, and only
// Note's.
describe("the account's own statement as /auth/me served it", () => {
  it('hands on Note\'s statement with both signatures, and nothing otherwise', () => {
    expect(accountPqOnlyServed()).toBeNull();
    noteAccountPqOnly({ pq_only: { note: { signature: 'c2ln', mldsa_signature: 'bWxkc2E=' } } });
    expect(accountPqOnlyServed()).toEqual({ signatureB64: 'c2ln', mldsaSignatureB64: 'bWxkc2E=' });
    for (const data of [
      undefined, null, {}, { pq_only: {} }, { pq_only: { track: { signature: 'c2ln', mldsa_signature: 'bWxkc2E=' } } },
      { pq_only: { note: { signature: 'c2ln' } } }, { pq_only: { note: { mldsa_signature: 'bWxkc2E=' } } },
      { pq_only: { note: { signature: '', mldsa_signature: 'x' } } }, { pq_only: { note: { signature: 1, mldsa_signature: 2 } } },
      { pq_only: { note: 'c2ln' } }, 'c2ln',
    ]) {
      noteAccountPqOnly(data);
      expect(accountPqOnlyServed(), JSON.stringify(data)).toBeNull();
    }
  });
});
