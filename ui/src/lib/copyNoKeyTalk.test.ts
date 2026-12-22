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
 * The copy rule: what a person reads never talks about keys (nobody knows
 * what that means) and "recovery key" and "passkey" are the only
 * exceptions, because people hold those. This pins the pure copy helpers to
 * the rule, so a new sentence saying "encryption key", "safety number",
 * "signature" or "rotate" fails here instead of reaching a reader. Internal
 * errors and console output are not copy and are not checked.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('./apiClient', () => ({ apiRequest: vi.fn() }));

import {
  keysUnavailableCopy, lockedNotesHeadline, lockedNotesHowTo, type KeysUnavailableReason,
} from './lockedCopy';
import { keyChangedMessage } from './recipientKeys';
import { plainAdvice, plainReason } from './blockedShareSummary';
import { inviteGrantText, type NotebookInvite } from './notebookInvites';
import {
  unconfirmedAttachmentTitle, unconfirmedAttachmentBody, keepAttachmentLabel,
  deleteUnconfirmedLabel, keepAttachmentFailed,
} from './attachmentTrust';
import type { WrapTrust } from '../stores/sharesInbox';
import en from './i18n/locales/en.json';

const BANNED = /\b(keys?|wrap\w*|unwrap\w*|pinned|fingerprints?|safety numbers?|rotat\w*|re-?key\w*|signatures?|signing|sealed)\b/i;
const ALLOWED = /\b(recovery key|passkeys?)\b/gi;

function expectPlain(text: string): void {
  expect(text.replace(ALLOWED, ''), text).not.toMatch(BANNED);
}

const REASONS: KeysUnavailableReason[] = ['not-federated', 'no-server-key', 'unreachable', 'app'];
const VERDICTS: WrapTrust[] = ['verified', 'unverified', 'unsigned-stripped', 'no-key', 'invalid'];

describe('what Note says uses plain words', () => {
  it('the locked-notes notices', () => {
    for (const reason of REASONS) {
      const { title, body } = keysUnavailableCopy(reason);
      expectPlain(title);
      expectPlain(body);
    }
    expectPlain(lockedNotesHeadline(1));
    expectPlain(lockedNotesHeadline(3));
    // The one allowed noun is what makes this sentence useful.
    expect(lockedNotesHowTo()).toMatch(/recovery key/);
    expectPlain(lockedNotesHowTo());
  });

  it('confirming someone who may have reset their password', () => {
    expectPlain(keyChangedMessage('ben@example.test'));
  });

  it('shares that were not opened', () => {
    for (const verdict of VERDICTS) {
      expectPlain(plainReason(verdict));
      expectPlain(plainAdvice(verdict));
    }
  });

  it('a file that could not be confirmed', () => {
    for (const text of [
      unconfirmedAttachmentTitle(), unconfirmedAttachmentBody(), keepAttachmentLabel(),
      deleteUnconfirmedLabel(), keepAttachmentFailed(),
    ]) expectPlain(text);
  });

  it('a notebook invitation that cannot be opened', () => {
    const invite: NotebookInvite = {
      notebookId: 'n1', shareId: 's1', shareIds: ['s1'], name: null, sharer: 'alice@example.test',
      sharerEmail: 'alice@example.test', permission: 'read', accepted: false, unreadable: true,
    };
    expectPlain(inviteGrantText(invite));
  });

  describe('sharing from a browser that cannot share', () => {
    let crypto: typeof import('./crypto');
    beforeAll(async () => {
      const store = () => {
        const m = new Map<string, string>();
        return {
          getItem: (k: string) => m.get(k) ?? null,
          setItem: (k: string, v: string) => void m.set(k, v),
          removeItem: (k: string) => void m.delete(k),
          clear: () => m.clear(),
          key: (i: number) => [...m.keys()][i] ?? null,
          get length() { return m.size; },
        };
      };
      vi.stubGlobal('sessionStorage', store());
      vi.stubGlobal('localStorage', store());
      crypto = await import('./crypto');
    });

    it('says what to do, not which key is missing', () => {
      // In a browser, and in the apps.
      expectPlain(crypto.signingKeyMismatchMessage(false));
      expectPlain(crypto.signingUnavailableMessage(false));
      expectPlain(crypto.signingKeyMismatchMessage(true));
      expectPlain(crypto.signingUnavailableMessage(true));
    });

    it('in the apps, sends nobody to a browser or the account portal', () => {
      for (const words of [crypto.signingKeyMismatchMessage(true), crypto.signingUnavailableMessage(true)]) {
        expect(words).not.toMatch(/browser|account portal/i);
        expect(words).toContain('Sign out of Note on this device and sign in again');
      }
      // In a browser, the browser's words.
      expect(crypto.signingKeyMismatchMessage(false)).toBe(
        "This browser isn't set up to share for your account. Sign in again at the account portal, then share again.");
      expect(crypto.signingUnavailableMessage(false)).toBe(
        "This browser can't share for your account right now. Sign in again at the account portal, then share again.");
    });

    it("tells the apps from a browser by the shells' own markers", () => {
      const nav = globalThis.navigator;
      const win = (globalThis as { window?: unknown }).window;
      // A plain browser (here: no window, Node's own user agent).
      expect(crypto.signingKeyMismatchMessage()).toBe(crypto.signingKeyMismatchMessage(false));
      try {
        // The Android shell: its user agent token (WebAppActivity.kt SHELL_UA_TOKEN).
        vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Linux; Android 16) PingolinNativeShell' });
        expect(crypto.signingKeyMismatchMessage()).toBe(crypto.signingKeyMismatchMessage(true));
        expect(crypto.signingUnavailableMessage()).toBe(crypto.signingUnavailableMessage(true));
        // The iOS shell: the marker its WebShellView writes before any page script.
        vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_1 like Mac OS X)' });
        vi.stubGlobal('window', { __pingolinNativeShell: {} });
        expect(crypto.signingKeyMismatchMessage()).toBe(crypto.signingKeyMismatchMessage(true));
      } finally {
        // Only these two: the storage stubs above are this block's.
        vi.stubGlobal('navigator', nav);
        vi.stubGlobal('window', win);
      }
    });
  });

  // The words of the Share panel, the invitations, the shared inbox and its
  // security codes, wherever they are shown: all of them are in en.json.
  it('every line of sharing, the shared inbox and its security codes', () => {
    type Words = { [key: string]: string | Words };
    const lines = (node: string | Words): string[] =>
      typeof node === 'string' ? [node] : Object.values(node).flatMap(lines);
    const words = en as unknown as Record<string, Words>;
    for (const ns of ['share', 'sharedNotebooks', 'inbox', 'keyChange', 'invites', 'report', 'blockedShares']) {
      expect(Object.keys(words[ns] ?? {}).length, ns).toBeGreaterThan(0);
      for (const text of lines(words[ns])) expectPlain(text);
    }
  });

  it('the checker itself catches technical terms (positive control)', () => {
    expect(() => expectPlain("their encryption key changed")).toThrow();
    expect(() => expectPlain('Compare safety numbers')).toThrow();
    expect(() => expectPlain('This share has no signature')).toThrow();
    expect(() => expectPlain('If you still have your recovery key, restore them')).not.toThrow();
  });
});
