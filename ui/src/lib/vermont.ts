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
 * Whether this device is in Vermont, for an account under 18.
 *
 * In Vermont a minor's notifications are off until they turn a kind on, and none arrive from midnight until 6:01
 * (9 V.S.A. 2449d(a)(1)(H), 2449f(a)(5)). note-workers holds the pushes; this page says whether this browser is in
 * Vermont, from one yes or no the region Worker answers, and sends it with its push subscription. Inside the iOS and
 * Android shells the app itself asks and registers, and the page reads the server's `vermont` (any of the account's
 * registrations marked) instead. An adult's page never asks.
 *
 * Kept here: the last answer and when it was asked (at most every 30 minutes). Can't tell: the last answer stands;
 * never known: not in Vermont.
 */

const STORE_KEY = 'pingolin.vermont';
const CHECK_EVERY_MS = 30 * 60 * 1000;

/** The kinds a minor turns on. */
export const MINOR_PUSH_KINDS = ['reminders', 'shared_notes'] as const;
export type MinorPushKind = (typeof MINOR_PUSH_KINDS)[number];

export interface VermontAnswer {
  vermont: boolean;
  checkedAt: number;
}

/** The region Worker for this site; none on a local or unknown host. */
export function regionUrl(host: string = location.hostname): string | null {
  if (host === 'pingolin.com' || host.endsWith('.pingolin.com')) return 'https://region.pingolin.com/v1/vermont';
  if (host === 'pingolindev.com' || host.endsWith('.pingolindev.com')) return 'https://region.pingolindev.com/v1/vermont';
  return null;
}

export function lastAnswer(storage: Storage = localStorage): VermontAnswer | null {
  try {
    const raw = storage.getItem(STORE_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<VermontAnswer>;
    return typeof value.vermont === 'boolean' && typeof value.checkedAt === 'number'
      ? { vermont: value.vermont, checkedAt: value.checkedAt }
      : null;
  } catch {
    return null;
  }
}

/**
 * Asks the region Worker, at most every 30 minutes unless `force`, and keeps the answer. Returns the answer, or the
 * last one when it can't tell, or false when none was ever had.
 */
export async function checkVermont(
  opts: { force?: boolean; now?: number; fetchImpl?: typeof fetch; storage?: Storage; host?: string } = {},
): Promise<boolean> {
  const storage = opts.storage ?? localStorage;
  const now = opts.now ?? Date.now();
  const last = lastAnswer(storage);
  if (!opts.force && last && now - last.checkedAt < CHECK_EVERY_MS) return last.vermont;
  const url = regionUrl(opts.host);
  if (!url) return last?.vermont ?? false;
  try {
    const response = await (opts.fetchImpl ?? fetch)(url, { cache: 'no-store', credentials: 'omit' });
    if (!response.ok) return last?.vermont ?? false;
    const body = (await response.json()) as { vermont?: unknown };
    if (typeof body.vermont !== 'boolean') return last?.vermont ?? false;
    storage.setItem(STORE_KEY, JSON.stringify({ vermont: body.vermont, checkedAt: now }));
    return body.vermont;
  } catch {
    return last?.vermont ?? false;
  }
}

// What this page knows of the account and the server, for the gate below.
let minorAccount = false;
let serverMarked = false;
let kindsOn: string[] = [];

/** The account is a minor (auth's `minor`), or not. */
export function setVermontAccount(isMinor: boolean): void {
  minorAccount = isMinor;
  if (!isMinor) {
    serverMarked = false;
    kindsOn = [];
  }
}

/** What GET/PUT /api/v1/notifications/preferences said: the kinds turned on, and whether any device is marked. */
export function setVermontPreferences(prefs: { minor_pushes_on?: string[]; vermont?: boolean }): void {
  kindsOn = prefs.minor_pushes_on ?? [];
  serverMarked = !!prefs.vermont;
}

/**
 * Inside an app shell, the device's own answer: `vermont` in the device snapshot both shells inject
 * (`window.__pingolinDevice`, pushed at document start and again with `pingolin-device-changed`). Preferred over the
 * server's `vermont` there: a phone in polling mode registers nothing, so the server never marks it. Absent in a
 * browser and in shells from before it.
 */
export function shellVermont(): boolean | undefined {
  const device = (globalThis as { __pingolinDevice?: { vermont?: unknown } }).__pingolinDevice;
  return typeof device?.vermont === 'boolean' ? device.vermont : undefined;
}

/** A minor whose device is in Vermont: the per-kind switches, and no prompt to turn notifications on. */
export function isVermontMinor(storage: Storage = localStorage): boolean {
  if (!minorAccount) return false;
  const shell = shellVermont();
  if (shell !== undefined) return shell;
  return (lastAnswer(storage)?.vermont ?? false) || serverMarked;
}

type Nudge = { postMessage(m: string): void };

/**
 * Inside an app shell, after a kind was turned on: the app asks for the system notification
 * permission now, which is the one moment it may be asked for. Both shells take `'notifications'`
 * on their `pingolinNudge` channel: the object Android injects (`window.pingolinNudge`, as `'sync'`
 * uses) or iOS's message handler. Returns whether a shell took it; in a browser the page asks the
 * browser itself.
 */
export function askShellForNotifications(): boolean {
  const w = globalThis as { pingolinNudge?: Nudge; webkit?: { messageHandlers?: { pingolinNudge?: Nudge } } };
  try {
    const nudge = w.pingolinNudge ?? w.webkit?.messageHandlers?.pingolinNudge;
    if (!nudge) return false;
    nudge.postMessage('notifications');
    return true;
  } catch {
    return false;
  }
}

/** What a push subscription carries: for a minor, the last answer; for anyone else, nothing. */
export function vermontReport(storage: Storage = localStorage): boolean | undefined {
  return minorAccount ? (lastAnswer(storage)?.vermont ?? false) : undefined;
}

/** Before a subscription is sent: a minor's page asks (at most every 30 minutes). */
export async function refreshVermont(): Promise<void> {
  if (minorAccount) await checkVermont();
}

/** From 00:00 until 06:01 in Vermont (America/New_York, the whole state's zone). */
export function vermontNight(now: Date = new Date()): boolean {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(now);
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  return hour < 6 || (hour === 6 && minute === 0);
}

/**
 * Whether this page may show a notification of `kind` itself: always for anyone else; for a Vermont
 * minor, only a kind they turned on, and never from 00:00 until 06:01.
 */
export function localNotificationAllowed(kind: MinorPushKind, now: Date = new Date(), storage: Storage = localStorage): boolean {
  if (!isVermontMinor(storage)) return true;
  return !vermontNight(now) && kindsOn.includes(kind);
}

/** The kinds this page knows are on. */
export function knownKindsOn(): string[] {
  return kindsOn;
}

const ASKED_KEY = 'pingolin.vermont.asked';

/** The once-only line: asked already for `kind` on this device, whether or not they turned it on. */
export function alreadyAsked(kind: MinorPushKind, storage: Storage = localStorage): boolean {
  try {
    return (JSON.parse(storage.getItem(ASKED_KEY) ?? '[]') as string[]).includes(kind);
  } catch {
    return false;
  }
}

export function markAsked(kind: MinorPushKind, storage: Storage = localStorage): void {
  try {
    const asked = new Set(JSON.parse(storage.getItem(ASKED_KEY) ?? '[]') as string[]);
    asked.add(kind);
    storage.setItem(ASKED_KEY, JSON.stringify([...asked]));
  } catch {
    /* not kept: the line may show once more */
  }
}

/** At sign-out: the answer and what was asked belong to this account's use of the device. */
export function forgetVermont(storage: Storage = localStorage): void {
  try {
    storage.removeItem(STORE_KEY);
    storage.removeItem(ASKED_KEY);
  } catch {
    /* nothing kept */
  }
  setVermontAccount(false);
}
