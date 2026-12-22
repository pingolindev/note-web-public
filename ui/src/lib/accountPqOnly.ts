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

/**
 * This account's own post-quantum-only statement for Note as /auth/me last served
 * it: its two signatures, base64. Only the hand-over from /auth/me to the check
 * that verifies and keeps it (lib/crypto keepOwnPqOnly): what was kept lives in
 * lib/pqOnlyKept, and an answer without one takes nothing back from there.
 */
let served: { signatureB64: string; mldsaSignatureB64: string } | null = null;

/** Set from the data of an /auth/me answer (stores/auth); none when it states none that reads. */
export function noteAccountPqOnly(data: unknown): void {
  const v = (data as { pq_only?: { note?: { signature?: unknown; mldsa_signature?: unknown } } } | null | undefined)?.pq_only?.note;
  served = v && typeof v.signature === 'string' && v.signature.length > 0
    && typeof v.mldsa_signature === 'string' && v.mldsa_signature.length > 0
    ? { signatureB64: v.signature, mldsaSignatureB64: v.mldsa_signature }
    : null;
}

/** The statement /auth/me last served for this account, to verify and keep, or null. */
export function accountPqOnlyServed(): { signatureB64: string; mldsaSignatureB64: string } | null {
  return served;
}
