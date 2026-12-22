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
 * Turning refused incoming shares into something a person can read.
 *
 * One row per share, each carrying the raw verdict string the crypto layer
 * produced, "Could not unwrap content key (wrong recipient or missing private
 * key)", with its own Dismiss button, would render that sentence twice, word
 * for word, for two notes from one sender, and on a phone the pair would fill
 * nearly half of the first screen.
 *
 * Two things are wrong there and they need different answers. The
 * duplication goes by grouping on the sender, because "2 notes from Alice"
 * is what the recipient actually has to act on; the per-note identity is
 * useless to them, they cannot open any of them. The jargon is handled here
 * rather than at the source: `reason` stays exactly as the store produced it
 * (it is the exact technical record, and `wrapTrust` is the verdict it came
 * from), and this module maps the verdict to a sentence and a next step.
 *
 * Kept as pure functions so the wording is testable without a DOM: the words
 * are the point.
 */

import type { BlockedShare, WrapTrust } from '../stores/sharesInbox';
import { t } from './i18n';

/** Server item_type for a notebook; anything else in a blocked set is a note. */
const ITEM_TYPE_NOTEBOOK = 2;

export interface BlockedShareGroup {
  /** Display name for the sender, their address, or a stand-in when the row carries none. */
  sender: string;
  /** Whether the row named the sender: a headline says "from someone" in a sentence of its own otherwise. */
  senderKnown: boolean;
  /** Every share from this sender, newest first. */
  shares: BlockedShare[];
  /** What to tell the user, in their words. */
  reason: string;
  /** What they can do about it. Empty when there is nothing. */
  advice: string;
  /** The technical verdicts behind `reason`, for the details line. */
  detail: string;
}

/**
 * Plain-language reason per verdict.
 *
 * Deliberately says what happened to the note, not what happened to the key:
 * "wrong recipient or missing private key" is a true statement about a wrap
 * and a meaningless one to a person who just wants to read a shared note.
 */
export function plainReason(trust: WrapTrust): string {
  switch (trust) {
    case 'unsigned-stripped':
      return t('blockedShares.reasonNotConfirmed');
    case 'invalid':
      return t('blockedShares.reasonNotConfirmed');
    case 'no-key':
      // Shared before this account existed: the sender's Note
      // finishes it by itself (lib/finishSingleInvitations, finishInvitations).
      return t('blockedShares.reasonBeforeAccount');
    default:
      return t('blockedShares.reasonNotOnThisDevice');
  }
}

/**
 * What the recipient can actually do. A banner with no next
 * step is furniture, which is why every row is dismissible,
 * but where re-sharing fixes it, say so, and where it does
 * not, say nothing rather than send them on an errand.
 */
export function plainAdvice(trust: WrapTrust): string {
  switch (trust) {
    case 'invalid':
      // A mismatched signature is the one case where "just re-share" is the
      // wrong advice: it is also what an impersonation attempt looks like.
      return t('blockedShares.adviceCheckElsewhere');
    case 'no-key':
      // Nothing to ask of anybody: the sender's own Note does it.
      return '';
    case 'unsigned-stripped':
      return t('blockedShares.adviceShareAgain');
    default:
      return t('blockedShares.adviceShareAgain');
  }
}

/** Newest first, so the group header matches what a reader expects to see. */
function bySharedAtDesc(a: BlockedShare, b: BlockedShare): number {
  return (b.sharedAt || '').localeCompare(a.sharedAt || '');
}

/**
 * Group blocked shares by sender, then by verdict within a sender.
 *
 * A sender who sent two notes that failed two different ways gets two groups:
 * merging them would force one wrong sentence onto both. That is rare; the
 * common case is one group per sender, which is the case the banner is
 * designed for.
 */
export function groupBlockedShares(blocked: readonly BlockedShare[]): BlockedShareGroup[] {
  const byKey = new Map<string, BlockedShare[]>();
  for (const b of blocked) {
    const sender = b.sharerEmail ?? '';
    const key = `${sender}\u0000${b.wrapTrust}`;
    const list = byKey.get(key);
    if (list) list.push(b);
    else byKey.set(key, [b]);
  }

  const groups: BlockedShareGroup[] = [];
  for (const [key, shares] of byKey) {
    const [sender] = key.split('\u0000');
    shares.sort(bySharedAtDesc);
    const trust = shares[0].wrapTrust;
    // The raw reasons, de-duplicated: two identical sentences for two
    // notes would be noise, so the details line must not reproduce them.
    const detail = [...new Set(shares.map(s => s.reason).filter(Boolean))].join(' ');
    groups.push({
      sender: sender || t('blockedShares.someone'),
      senderKnown: sender !== '',
      shares,
      reason: plainReason(trust),
      advice: plainAdvice(trust),
      detail,
    });
  }

  // Stable, predictable order: senders alphabetically, so the banner does not
  // reshuffle itself between renders.
  groups.sort((a, b) => a.sender.localeCompare(b.sender));
  return groups;
}

/** What a set of refused shares holds: notes, notebooks, or both ("items"). */
type Kind = 'notes' | 'notebooks' | 'items';

/**
 * What to call the things in a set of refused shares.
 *
 * A notebook object can be refused just like a note can, and calling one "a
 * shared note" sends the reader hunting for a note that was never shared. Where
 * a set mixes the two, "item" is the only word true of both.
 *
 * Each kind has whole sentences of its own (below), one and many, so that
 * every language can inflect the noun and what goes with it.
 */
function kindOf(shares: readonly BlockedShare[]): Kind {
  const kinds = new Set(shares.map(s => (s.itemType === ITEM_TYPE_NOTEBOOK ? 'notebook' : 'note')));
  if (kinds.size !== 1) return 'items';
  return [...kinds][0] === 'notebook' ? 'notebooks' : 'notes';
}

/**
 * "2 notes from alice@example.com" / "A notebook from someone". A sender the
 * row did not name has sentences of its own: a stand-in name dropped into
 * the named sentence would take the wrong case in German ("von jemandem").
 */
export function groupHeadline(group: BlockedShareGroup): string {
  const count = group.shares.length;
  const sender = group.sender;
  const kind = kindOf(group.shares);
  if (!group.senderKnown) {
    switch (kind) {
      case 'notes': return t('blockedShares.notesFromSomeone', { count });
      case 'notebooks': return t('blockedShares.notebooksFromSomeone', { count });
      case 'items': return t('blockedShares.itemsFromSomeone', { count });
    }
  }
  switch (kind) {
    case 'notes': return t('blockedShares.notesFrom', { count, sender });
    case 'notebooks': return t('blockedShares.notebooksFrom', { count, sender });
    case 'items': return t('blockedShares.itemsFrom', { count, sender });
  }
}

/** Banner title: the total across every group. */
export function bannerTitle(groups: readonly BlockedShareGroup[]): string {
  const all = groups.flatMap(g => g.shares);
  const count = all.length;
  const kind = kindOf(all);
  // Every one of them only waits for the sender's Note to finish sharing it:
  // nothing failed.
  if (all.length > 0 && all.every(s => s.wrapTrust === 'no-key')) {
    switch (kind) {
      case 'notes': return t('blockedShares.notesOnTheirWay', { count });
      case 'notebooks': return t('blockedShares.notebooksOnTheirWay', { count });
      case 'items': return t('blockedShares.itemsOnTheirWay', { count });
    }
  }
  switch (kind) {
    case 'notes': return t('blockedShares.notesNotOpened', { count });
    case 'notebooks': return t('blockedShares.notebooksNotOpened', { count });
    case 'items': return t('blockedShares.itemsNotOpened', { count });
  }
}
