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
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';

/**
 * Where parent-approved accounts are wired (lib/family.ts): these tests run
 * without a DOM, so the wiring is pinned in the source. A child's account
 * awaiting a parent must reach the awaiting screen from every way the page
 * learns who is signed in, and the family calls must reach auth.
 */
const SRC = join(__dirname, '..');
const read = (path: string) => readFileSync(join(SRC, path), 'utf8');

describe('parent-approved accounts, wired', () => {
  it('shows the awaiting screen instead of the notes, after the under-review gate', () => {
    const app = read('App.tsx');
    const pending = app.indexOf('when={authStore.isPending()}');
    const awaiting = app.indexOf('when={authStore.isAwaitingParent()}');
    const notes = app.indexOf('{props.children}');
    expect(pending).toBeGreaterThan(-1);
    expect(awaiting).toBeGreaterThan(pending);
    expect(notes).toBeGreaterThan(awaiting);
    expect(app).toContain('<AwaitingParent />');
  });

  it('takes minor from every answer that says who is signed in, and keeps it for an offline start', () => {
    const auth = read('stores/auth.ts');
    expect(auth).toContain('minor: minorOf(userData.data.minor),');
    expect(auth).toContain('minor: minorOf(s.minor),');
    expect(auth).toContain('minor: u.minor ?? null,');
    expect(auth).toMatch(/adoptPlan\(body\.data\);\s*adoptMinor\(body\.data\);/);
    expect(auth).toContain('isAwaitingParent: () => awaitingParent(user()?.minor),');
  });

  it("has the Terms one tap away in the I'm 18 now question", () => {
    const settings = read('components/SettingsPanel.tsx');
    expect(settings).toMatch(/message: FAMILY_COPY\.grownUp,[\s\S]{0,200}link: \{ label: FAMILY_COPY\.terms, href: 'https:\/\/pingolin\.com\/terms' \}/);
    expect(read('components/ConfirmDialog.tsx')).toContain('<a href={link().href} target="_blank" rel="noopener noreferrer">');
  });

  it("offers no Google scanner, nor its setting, to an under-13 account in the Android app", () => {
    const button = read('components/AttachmentButton.tsx');
    expect(button).toContain('const scannable = canScan() && !(isAndroidShell() && googleScannerBarred(authStore.minor()));');
    const settings = read('components/SettingsPanel.tsx');
    expect(settings).toMatch(/deviceOnlyRows = \(\) => deviceRows\(\)\.filter\([\s\S]{0,300}r\.id === SCANNER_ROW && googleScannerBarred\(authStore\.minor\(\)\)/);
  });

  it('links the Privacy Policy and its US notice from Settings, in the browser and the apps alike', () => {
    const settings = read('components/SettingsPanel.tsx');
    const about = settings.slice(settings.indexOf('<h3>About</h3>'));
    const privacy = about.indexOf('href={PRIVACY_POLICY_URL}');
    const notice = about.indexOf('href={US_PRIVACY_NOTICE_URL}');
    expect(privacy).toBeGreaterThan(-1);
    expect(notice).toBeGreaterThan(privacy);
    expect(about.slice(notice, notice + 200)).toContain('US privacy notice');
    // Not behind the browser-only licences link's check.
    expect(about.indexOf('<Show when={!isAndroidShell() && !isIosShell()}>')).toBeGreaterThan(notice);
  });

  it("sends the family calls and auth's config to auth, ahead of the note server's /api", () => {
    const dockerfile = readFileSync(join(SRC, '..', '..', 'Dockerfile.ui'), 'utf8');
    const family = dockerfile.indexOf('location /api/v1/family {');
    const config = dockerfile.indexOf('location = /api/config {');
    const api = dockerfile.indexOf('location /api {');
    expect(family).toBeGreaterThan(-1);
    expect(config).toBeGreaterThan(-1);
    expect(dockerfile.slice(family, family + 200)).toContain('proxy_pass ${AUTH_API_URL}/api/v1/family;');
    expect(dockerfile.slice(config, config + 200)).toContain('proxy_pass ${AUTH_API_URL}/api/config;');
    expect(family).toBeLessThan(api);
    expect(config).toBeLessThan(api);
  });
});

/** The text of a store method, from its first line to the `},` that closes it. */
const method = (source: string, firstLine: string) => {
  const start = source.indexOf(firstLine);
  expect(start).toBeGreaterThan(-1);
  const end = source.indexOf('\n  },\n', start);
  expect(end).toBeGreaterThan(start);
  return source.slice(start, end);
};

describe('"Save my notes" on the waiting screen', () => {
  it('shows only when there is something to save, and saves with the export Settings uses', () => {
    const awaiting = read('components/AwaitingParent.tsx');
    const button = awaiting.indexOf('{FAMILY_COPY.saveNotes}');
    expect(button).toBeGreaterThan(-1);
    expect(awaiting.lastIndexOf('<Show when=', button)).toBe(awaiting.lastIndexOf('<Show when={notesToSave(saved())}>', button));
    const dialog = awaiting.indexOf('<ExportDialog');
    expect(awaiting.lastIndexOf('<Show when=', dialog)).toBe(awaiting.lastIndexOf('<Show when={saveOpen() && notesToSave(saved())}>', dialog));
    expect(awaiting).toContain('source = await readOwnBackup();');
    // Kept only for the account it was read for.
    expect(awaiting).toContain('if (keysHere() === account) setSaved(source);');
    expect(awaiting).toContain('const result = await exportBackup(source, {');
    expect(read('lib/family.ts')).toContain("saveNotes: 'Save my notes',");
    expect(read('components/SettingsPanel.tsx')).toContain(
      'const result = await exportBackup({\n        notes: notesStore.notes().filter(n => !n.deleted && n.foreignOwner !== true),',
    );
  });

  it('the rest of the waiting screen stays as it was', () => {
    const awaiting = read('components/AwaitingParent.tsx');
    for (const kept of ['{FAMILY_COPY.awaitingTitle}', '{FAMILY_COPY.askParent}', '{FAMILY_COPY.haveCode}', '{FAMILY_COPY.aboutLocation}', '{FAMILY_COPY.signOut}', 'askAParent(email())', 'redeemCode(code())']) {
      expect(awaiting).toContain(kept);
    }
  });

  it('the child may only read: nothing on the way writes, shares or invites', () => {
    // The screen reaches the notes only through the read and the export.
    const awaiting = read('components/AwaitingParent.tsx');
    for (const never of ['notesStore', 'notebooksStore', 'sharesInbox', 'shareUtils', 'remindersStore', 'apiRequest', 'method:']) {
      expect(awaiting).not.toContain(never);
    }
    const save = read('lib/saveMyNotes.ts');
    expect(save).toContain('await notesStore.readOwnNotes()');
    expect(save).toContain('await remindersStore.readAll()');
    expect(save).not.toMatch(/\.sync\(|method:/);

    const notes = method(read('stores/notes.ts'), '  async readOwnNotes(): Promise<OwnNotesRead | null> {');
    expect(notes).toContain('const result = await apiRequest<SyncResponse>(url);');
    expect(notes).toContain('notebooksStore.openListOf(lists)');
    expect(notes).not.toMatch(/method:|noteDb\.|scopedSetItem|loadFromSyncedItems|\bsync\(|\bset[A-Z]\w*\(/);

    const unsent = method(read('stores/notes.ts'), '  async unsentOwnNotes(): Promise<NoteItem[]> {');
    expect(unsent).toContain('await noteDb.listPending()');
    expect(unsent).not.toMatch(/apiRequest|queuePending|removePending|putNote|\bset[A-Z]\w*\(/);
    expect(save).toContain('await notesStore.unsentOwnNotes()');

    const list = method(read('stores/notebooks.ts'), '  openListOf(rows:');
    expect(list).toContain('openList(newest)');
    expect(list).not.toMatch(/apiRequest|persistToServer|save[A-Z]\w*\(|\bset[A-Z]\w*\(/);

    const reminders = method(read('stores/reminders.ts'), '  async readAll(): Promise<Reminder[] | null> {');
    expect(reminders).toContain("await apiRequest<ServerReminder[]>('/api/v1/reminders');");
    expect(reminders).not.toMatch(/method:|setReminders|setLoaded|scheduleLocal/);

    // The export reads what it is given, never a store.
    expect(read('lib/backupExport.ts').match(/from '\.\.\/stores\/[^']+'/g)).toEqual(["from '../stores/notes'"]);
    expect(read('lib/backupExport.ts')).toContain("import type { NoteItem } from '../stores/notes';");
  });
});

describe('no push registration while the account waits for a parent', () => {
  it('signing in: a waiting account registers none and drops any this browser holds', () => {
    const auth = read('stores/auth.ts');
    expect(auth).toContain(`      if (!mayRegisterPush(confirmed.minor)) {
        void unsubscribePush();
      } else if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        void ensurePushSubscription();
      }`);
  });

  it('the approval changing: dropped as the account goes back to waiting, back once a parent approves', () => {
    const auth = read('stores/auth.ts');
    const start = auth.indexOf('function setMinor(minor: Minor | null): void {');
    const body = auth.slice(start, auth.indexOf('\n}\n', start));
    expect(body).toContain('if (allowedBefore && !allowed) {\n    void unsubscribePush();');
    expect(body).toContain("} else if (!allowedBefore && allowed && typeof Notification !== 'undefined' && Notification.permission === 'granted') {\n    void ensurePushSubscription();");
  });

  it('every other subscribe asks the same rule', () => {
    expect(read('components/ReminderPicker.tsx')).toContain('if (mayRegisterPush(authStore.minor())) ensurePushSubscription().catch(() => {});');
    // Only these places subscribe (besides lib/webPush.ts, which defines it).
    const walk = (dir: string): string[] => readdirSync(join(SRC, dir), { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? walk(join(dir, e.name)) : /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []);
    const callers = walk('.').filter((f) => f !== join('.', 'lib', 'webPush.ts') && read(f).includes('ensurePushSubscription(')).sort();
    expect(callers).toEqual([join('.', 'components', 'ReminderPicker.tsx'), join('.', 'stores', 'auth.ts')]);
  });
});
