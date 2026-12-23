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
 * Every operation that needs a private key, behind one door.
 *
 * In a browser and in the Android shell the page holds its own keys and these
 * run locally. In the iOS shell (lib/keyBridge.ts) the page holds only the
 * vault key and the two public keys, and these go over the native bridge,
 * which answers with results and never with a key (the long-term X25519 key
 * also opens every Track circle-key wrap, so it must not be handed to
 * server-delivered JavaScript).
 *
 * All three are async because the bridge is. Callers keep their policies:
 * a wrap that cannot be signed is not sent, a wrap that does not open is
 * skipped, and a bridge that fails outright is "try again later".
 */
import {
  unwrapContentKeyFromSender,
  signNoteShareWrap,
  ensureSigningKey,
  hasSigningKey,
  sealShareContentKey,
  getPinnedUserKeys,
  kemIsThePinnedOne,
  checkNoteShareXWingSeal,
  openNoteShareXWingSeal,
  hasPqRoot,
  type NoteShareWrapParams,
  getPinnedUserMldsaKey,
} from './crypto';
import { bridgeMarker, callKeyBridge } from './keyBridge';
import { halfRequired, noteVerifiedHalf } from './sharePairsAnchor';

const B64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** Standard padded base64 → bytes, without depending on libsodium being ready
 *  (the bridge replies can arrive before any local crypto has been needed). */
function fromBase64(value: string): Uint8Array | null {
  if (!B64.test(value)) return null;
  try {
    const bin = atob(value);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/**
 * Open share wraps addressed to this user (crypto_box_seal_open). One result
 * per wrap, in order: the 32-byte content key, or null for a wrap that does
 * not open. Throws when the bridge itself fails, so the caller can leave the
 * inbox as it was for the next sync instead of marking shares unreadable.
 */
export async function openSealedKeys(
  sealedB64: string[],
  onReply: () => void = () => {},
): Promise<(Uint8Array | null)[]> {
  if (!bridgeMarker()) return sealedB64.map(s => unwrapContentKeyFromSender(s));
  // `onReply` at every answer of the bridge, not once at the end. In the iOS
  // shell this is one message per wrap, each answered on the app's main
  // thread after two reads of the Keychain: for an inbox of thousands of rows
  // the whole batch can take longer than the minute a sync may be quiet
  // (lib/oneAtATime), and the sync would be given up on, again and again,
  // each new one queueing its own batch behind the last.
  const replies = await Promise.all(sealedB64.map(async (sealed) => {
    const reply = await callKeyBridge<{ key?: string | null }>({ op: 'openSealedKey', sealed });
    try { onReply(); } catch { /* the caller's bookkeeping never fails an open */ }
    return reply;
  }));
  return replies.map(r => {
    const key = typeof r?.key === 'string' ? fromBase64(r.key) : null;
    return key && key.length === 32 ? key : null;
  });
}

/** Can this session sign a share wrap right now? In a browser this may install
 *  the legacy X25519-derived key (ensureSigningKey); in the bridge shell it is
 *  the shell's word, and never that shortcut. */
export function canSign(): boolean {
  return bridgeMarker() ? hasSigningKey() : ensureSigningKey();
}

/**
 * Ed25519-sign a note share-invite wrap: 128 lowercase hex chars. Throws when
 * signing is unavailable or the bridge fails; callers already refuse to send
 * a share they could not sign.
 */
export async function signShareWrap(params: NoteShareWrapParams): Promise<string> {
  if (!bridgeMarker()) return signNoteShareWrap(params);
  const reply = await callKeyBridge<{ signature?: string }>({
    op: 'signShareWrap',
    senderUserId: params.senderUserId,
    recipientUserId: params.recipientUserId,
    itemId: params.itemId,
    contentKeyVersion: params.contentKeyVersion >>> 0,
    wrappedKey: params.wrappedKeyBase64,
  });
  const sig = reply?.signature;
  if (typeof sig !== 'string' || !/^[0-9a-f]{128}$/.test(sig)) {
    throw new Error('key bridge returned no valid signature');
  }
  return sig;
}

/** Bytes → standard padded base64, without depending on libsodium (see fromBase64). */
function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

/** What sealShareKey takes: crypto.sealShareContentKey's parameters. */
export type ShareSealParams = Parameters<typeof sealShareContentKey>[0];

/**
 * Post-quantum writer: a share's content key sealed to the recipient's X-Wing key and signed,
 * to send beside the classical box, or null. In a browser and the Android shell the page seals
 * it itself (crypto.sealShareContentKey). In the iOS shell, which keeps the signing key, the
 * bridge seals and signs, only to a key the recipient's account statement vouches for under
 * the keys this page pinned for them. Never throws: a shell without the op, or one that fails,
 * means no seal, and the box goes alone.
 */
export async function sealShareKey(
  params: ShareSealParams,
): Promise<{ pqWrappedKeyB64: string; pqWrapSignatureHex: string; pqWrapSignatureMldsaHex?: string } | null> {
  if (!bridgeMarker()) return sealShareContentKey(params);
  if (!hasSigningKey() || params.contentKey.length !== 32) return null;
  if (!params.recipientKemHex || !params.kemStatementSignatureHex) return null;
  try {
    const pin = getPinnedUserKeys(params.recipientUserId);
    if (!pin || pin.conflict) return null;
    // Only to the X-Wing key the contact's pair-signed statement named, once one is pinned.
    if (!kemIsThePinnedOne(params.recipientUserId, params.recipientKemHex)) return null;
    const reply = await callKeyBridge<{ pqWrappedKey?: string | null; pqWrapSignature?: string; pqWrapSignatureMldsa?: string | null }>({
      op: 'sealShareKey',
      contentKey: toBase64(params.contentKey),
      itemId: params.itemId,
      generation: params.generation >>> 0,
      senderUserId: params.senderUserId,
      recipientUserId: params.recipientUserId,
      recipientSharingPublicKey: pin.sharingPubkeyHex,
      recipientSigningPublicKey: pin.signingPubkeyHex,
      recipientKemPublicKey: params.recipientKemHex,
      kemKeySignature: params.kemStatementSignatureHex,
    });
    const seal = reply?.pqWrappedKey;
    const signature = reply?.pqWrapSignature;
    if (typeof seal !== 'string' || !B64.test(seal) || typeof signature !== 'string' || !/^[0-9a-f]{128}$/.test(signature)) {
      return null;
    }
    // The shell's ML-DSA half, when it made one (3309 bytes, hex); anything else goes unsent.
    const half = reply?.pqWrapSignatureMldsa;
    return {
      pqWrappedKeyB64: seal,
      pqWrapSignatureHex: signature,
      ...(typeof half === 'string' && /^[0-9a-f]{6618}$/.test(half) ? { pqWrapSignatureMldsaHex: half } : {}),
    };
  } catch {
    return null;
  }
}

/** What checkShareSeal takes: crypto.checkNoteShareXWingSeal's parameters. */
export type ShareSealCheckParams = Parameters<typeof checkNoteShareXWingSeal>[0];

/**
 * What a bridge check or open needs for the seal signature's ML-DSA half: the half, and the
 * sender's ML-DSA key as this page pinned it (as it passes the signer it pinned). Nothing
 * without a half or a pinned key: the shell's Ed25519 check then decides, as before.
 */
function mldsaBridgeFields(params: ShareSealCheckParams): { mldsaSignature?: string; signerMldsa?: string } {
  if (!params.mldsaHex) return {};
  const pinned = getPinnedUserMldsaKey(params.senderUserId);
  return pinned ? { mldsaSignature: params.mldsaHex, signerMldsa: pinned } : {};
}

/**
 * Post-quantum reader: what a share's X-Wing seal says about the key its classical box opened to:
 * 'same', 'another' (the caller refuses the share like a bad signature) or 'aside' (the box
 * stands). In a browser and the Android shell the page checks with the root it holds
 * (crypto.checkNoteShareXWingSeal). In the iOS shell, which keeps the root, the bridge checks a
 * seal addressed to the signed-in account. A shell without the op, or any failure, is 'aside', as
 * for a tab without the root.
 */
export async function checkShareSeal(
  params: ShareSealCheckParams,
  contentKey: Uint8Array,
): Promise<'same' | 'another' | 'aside'> {
  // From the item's anchor on (lib/sharePairsAnchor), a seal needs its ML-DSA half.
  if (!params.mldsaHex && halfRequired(params.itemId, params.generation)) return 'aside';
  const halfChecked = halfIsChecked(params);
  const verdict = await checkShareSealHere(params, contentKey);
  if (verdict === 'same' && halfChecked) noteVerifiedHalf(params.itemId, params.generation);
  return verdict;
}

/**
 * Whether a seal's check verifies its ML-DSA half: one came, and an ML-DSA key is pinned for the
 * sender (read before the check, as the check reads it), so a seal that stands had it verified.
 */
function halfIsChecked(params: ShareSealCheckParams): boolean {
  return !!params.mldsaHex && !!getPinnedUserMldsaKey(params.senderUserId);
}

async function checkShareSealHere(
  params: ShareSealCheckParams,
  contentKey: Uint8Array,
): Promise<'same' | 'another' | 'aside'> {
  if (!bridgeMarker()) return checkNoteShareXWingSeal(params, contentKey);
  if (contentKey.length !== 32) return 'aside';
  try {
    const reply = await callKeyBridge<{ verdict?: string }>({
      op: 'checkShareSeal',
      contentKey: toBase64(contentKey),
      seal: params.sealB64,
      signature: params.signatureHex,
      signer: params.signerHex,
      senderUserId: params.senderUserId,
      itemId: params.itemId,
      generation: params.generation >>> 0,
      // The ML-DSA half, and the sender's ML-DSA key as this page pinned it, as with the
      // signer.
      ...mldsaBridgeFields(params),
    });
    const verdict = reply?.verdict;
    return verdict === 'same' || verdict === 'another' ? verdict : 'aside';
  } catch {
    return 'aside';
  }
}

/**
 * Seals alone: whether this page opens a share whose key is a seal with no box, and so asks the
 * inbox for such shares: it holds the root (a browser, the Android shell), or the iOS shell says
 * it opens them.
 */
export function canOpenShareSealsAlone(): boolean {
  const marker = bridgeMarker();
  if (marker) return marker.sealsAlone;
  try {
    return hasPqRoot();
  } catch {
    // No crypto module to ask (a page still loading it): ask for nothing new.
    return false;
  }
}

/**
 * Seals alone: a share's content key from its seal when the share has no box. In a browser and
 * the Android shell the page opens it with the root it holds (crypto.openNoteShareXWingSeal); in
 * the iOS shell, which keeps the root, the bridge opens one addressed to the signed-in account
 * (op `openShareSeal`). Null for anything else, a shell without the op, or a bridge failure: the
 * share reads as one this device cannot open yet.
 */
export async function openShareSeal(params: ShareSealCheckParams): Promise<Uint8Array | null> {
  // From the item's anchor on (lib/sharePairsAnchor), a seal needs its ML-DSA half.
  if (!params.mldsaHex && halfRequired(params.itemId, params.generation)) return null;
  const halfChecked = halfIsChecked(params);
  const key = await openShareSealHere(params);
  if (key && halfChecked) noteVerifiedHalf(params.itemId, params.generation);
  return key;
}

async function openShareSealHere(params: ShareSealCheckParams): Promise<Uint8Array | null> {
  const marker = bridgeMarker();
  if (!marker) return openNoteShareXWingSeal(params);
  if (!marker.sealsAlone) return null;
  try {
    const reply = await callKeyBridge<{ key?: string }>({
      op: 'openShareSeal',
      seal: params.sealB64,
      signature: params.signatureHex,
      signer: params.signerHex,
      senderUserId: params.senderUserId,
      itemId: params.itemId,
      generation: params.generation >>> 0,
      ...mldsaBridgeFields(params),
    });
    const key = typeof reply?.key === 'string' && B64.test(reply.key) ? fromBase64(reply.key) : null;
    return key && key.length === 32 ? key : null;
  } catch {
    return null;
  }
}

/**
 * The vault keys of identities from before a password reset, from the bridge
 * shell. Null outside it; the page derives them itself there
 * (lib/previousIdentities.ts). Never throws: like loadPreviousIdentities, a
 * failure only means older notes stay locked.
 */
/** The shell did not answer: the call failed. Not "nothing was recovered". */
export type BridgeNoAnswer = 'no-answer';

export async function bridgePreviousVaultKeys(): Promise<Uint8Array[] | null | BridgeNoAnswer> {
  if (!bridgeMarker()) return null;
  try {
    const reply = await callKeyBridge<{ keys?: unknown }>({ op: 'previousVaultKeys' });
    const keys = Array.isArray(reply?.keys) ? reply.keys : [];
    return keys
      .map(k => (typeof k === 'string' ? fromBase64(k) : null))
      .filter((k): k is Uint8Array => !!k && k.length === 32);
  } catch {
    // One failed call is no answer. Read as "none", it would mark the session
    // answered, and the notebook rebuild and the note rescue would go ahead on
    // keys the recovered ones would have opened.
    return 'no-answer';
  }
}
