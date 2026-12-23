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

import { afterEach, describe, expect, it } from 'vitest';
import {
  alreadyAsked,
  askShellForNotifications,
  checkVermont,
  forgetVermont,
  isVermontMinor,
  localNotificationAllowed,
  markAsked,
  regionUrl,
  setVermontAccount,
  setVermontPreferences,
  shellVermont,
  vermontNight,
  vermontReport,
} from './vermont';

/** An in-memory Storage. */
function memory(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k) => map.get(k) ?? null,
    key: (i) => [...map.keys()][i] ?? null,
    removeItem: (k) => void map.delete(k),
    setItem: (k, v) => void map.set(k, String(v)),
  };
}

const answering = (vermont: boolean): typeof fetch =>
  (async () => new Response(JSON.stringify({ vermont }), { status: 200 })) as unknown as typeof fetch;

afterEach(() => setVermontAccount(false));

describe('the region Worker for this site', () => {
  it('is prod for pingolin.com, dev for pingolindev.com, none elsewhere', () => {
    expect(regionUrl('note.pingolin.com')).toBe('https://region.pingolin.com/v1/vermont');
    expect(regionUrl('note.pingolindev.com')).toBe('https://region.pingolindev.com/v1/vermont');
    expect(regionUrl('localhost')).toBeNull();
  });
});

describe('the window, from 00:00 until 06:01 in Vermont', () => {
  // The same edges as push-server, track-backend and note-workers.
  it('in winter runs from 05:00 until 11:01 UTC', () => {
    expect(vermontNight(new Date('2027-01-15T04:59:59Z'))).toBe(false);
    expect(vermontNight(new Date('2027-01-15T05:00:00Z'))).toBe(true);
    expect(vermontNight(new Date('2027-01-15T11:00:59Z'))).toBe(true);
    expect(vermontNight(new Date('2027-01-15T11:01:00Z'))).toBe(false);
  });
  it('in summer runs from 04:00 until 10:01 UTC', () => {
    expect(vermontNight(new Date('2027-07-15T03:59:59Z'))).toBe(false);
    expect(vermontNight(new Date('2027-07-15T04:00:00Z'))).toBe(true);
    expect(vermontNight(new Date('2027-07-15T10:00:59Z'))).toBe(true);
    expect(vermontNight(new Date('2027-07-15T10:01:00Z'))).toBe(false);
  });
});

describe('a minor in Vermont', () => {
  it('is known from this browser or from the server', async () => {
    const storage = memory();
    setVermontAccount(true);
    expect(isVermontMinor(storage)).toBe(false);
    setVermontPreferences({ vermont: true });
    expect(isVermontMinor(storage)).toBe(true);
    setVermontPreferences({ vermont: false });
    await checkVermont({ storage, host: 'note.pingolin.com', fetchImpl: answering(true) });
    expect(isVermontMinor(storage)).toBe(true);
    expect(vermontReport(storage)).toBe(true);
    setVermontAccount(false);
    expect(isVermontMinor(storage)).toBe(false);
    expect(vermontReport(storage)).toBeUndefined();
  });

  it('gets the page’s own reminders only with reminders on, and never at night', () => {
    const storage = memory();
    const day = new Date('2027-01-15T17:00:00Z');
    const night = new Date('2027-01-15T07:00:00Z');
    expect(localNotificationAllowed('reminders', night, storage)).toBe(true); // nobody known: as before
    setVermontAccount(true);
    setVermontPreferences({ vermont: true, minor_pushes_on: [] });
    expect(localNotificationAllowed('reminders', day, storage)).toBe(false);
    setVermontPreferences({ vermont: true, minor_pushes_on: ['reminders'] });
    expect(localNotificationAllowed('reminders', day, storage)).toBe(true);
    expect(localNotificationAllowed('reminders', night, storage)).toBe(false);
    expect(localNotificationAllowed('shared_notes', day, storage)).toBe(false);
  });

  it('inside an app shell, follows the shell’s own answer over the server’s', () => {
    const g = globalThis as { __pingolinDevice?: unknown };
    const storage = memory();
    setVermontAccount(true);
    setVermontPreferences({ vermont: true });
    try {
      g.__pingolinDevice = { rows: [] };
      expect(shellVermont()).toBeUndefined();
      expect(isVermontMinor(storage)).toBe(true); // no shell answer: the server's
      g.__pingolinDevice = { rows: [], vermont: false };
      expect(isVermontMinor(storage)).toBe(false);
      setVermontPreferences({ vermont: false });
      g.__pingolinDevice = { vermont: true }; // polling mode: the server never marked it
      expect(isVermontMinor(storage)).toBe(true);
    } finally {
      delete g.__pingolinDevice;
    }
  });

  it('asks the shell, not the page, for the system permission when a kind is turned on', () => {
    const g = globalThis as { pingolinNudge?: unknown; webkit?: unknown };
    const sent: string[] = [];
    try {
      expect(askShellForNotifications()).toBe(false); // a browser
      g.pingolinNudge = { postMessage: (m: string) => sent.push(`android:${m}`) };
      expect(askShellForNotifications()).toBe(true);
      delete g.pingolinNudge;
      g.webkit = { messageHandlers: { pingolinNudge: { postMessage: (m: string) => sent.push(`ios:${m}`) } } };
      expect(askShellForNotifications()).toBe(true);
      expect(sent).toEqual(['android:notifications', 'ios:notifications']);
    } finally {
      delete g.pingolinNudge;
      delete g.webkit;
    }
  });

  it('is asked once per kind on a device, and sign-out forgets both', async () => {
    const storage = memory();
    expect(alreadyAsked('reminders', storage)).toBe(false);
    markAsked('reminders', storage);
    expect(alreadyAsked('reminders', storage)).toBe(true);
    expect(alreadyAsked('shared_notes', storage)).toBe(false);
    await checkVermont({ storage, host: 'note.pingolin.com', fetchImpl: answering(true) });
    forgetVermont(storage);
    expect(alreadyAsked('reminders', storage)).toBe(false);
    setVermontAccount(true);
    expect(isVermontMinor(storage)).toBe(false);
  });
});
