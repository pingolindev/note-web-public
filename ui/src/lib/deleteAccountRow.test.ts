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
import { readFileSync } from 'fs';
import { join } from 'path';
import { translate } from './i18n/translate';

/**
 * "Delete account" in Settings, in the apps.
 *
 * The Android and iOS shells push an `account` row that opens account
 * deletion. The page names it, instead of showing the shell's word
 * for it ("Account" on Android, "Manage" on iOS), and puts it last
 * under the Account heading; the shells open their confirmation
 * straight from it, with no sheet holding one button in between. The
 * shells' side is in their own repos; this binds the page's.
 */
const SRC = join(__dirname, '..');
const PANEL = readFileSync(join(SRC, 'components', 'SettingsPanel.tsx'), 'utf-8');
const CSS = readFileSync(join(SRC, 'index.css'), 'utf-8');

/** The Account section's JSX: from its heading to the next section. */
const accountSection = (() => {
  const start = PANEL.indexOf("<h3>{t('settings.account')}</h3>");
  expect(start, 'no Account heading').toBeGreaterThan(-1);
  return PANEL.slice(start, PANEL.indexOf('<div class="settings-section">', start));
})();

describe('Delete account in the Account section', () => {
  it('is the shell\'s `account` row, named by the page, whatever the shell calls it', () => {
    expect(PANEL).toMatch(/const deleteAccountRow = \(\) => accountDeviceRows\(\)\.find\(r => r\.id === 'account'\);/);
    expect(accountSection).toMatch(/<button class="device-row-danger" onClick=\{\(\) => openDeviceSettings\(r\(\)\.section\)\}>\s*\{t\('settings\.deleteAccount'\)\}\s*<\/button>/);
    expect(translate('en', 'settings.deleteAccount')).toBe('Delete account');
    expect(translate('en', 'settings.account')).toBe('Account');
  });

  it('comes after everything reversible: email, recovery address, display name', () => {
    const at = accountSection.indexOf("{t('settings.deleteAccount')}");
    expect(translate('en', 'settings.email')).toBe('Email');
    expect(translate('en', 'settings.recoveryEmail')).toBe('Recovery email');
    for (const before of ["<label>{t('settings.email')}</label>", "<label>{t('settings.recoveryEmail')}</label>", 'id="display-name"']) {
      const i = accountSection.indexOf(before);
      expect(i, `${before} is in the section`).toBeGreaterThan(-1);
      expect(i, `${before} comes before Delete account`).toBeLessThan(at);
    }
  });

  it('nothing from the shell is rendered under the heading any more', () => {
    // The old place: the shell's rows straight after <h3>Account</h3>.
    const head = accountSection.slice(0, accountSection.indexOf("<label>{t('settings.email')}</label>"));
    expect(head).not.toMatch(/accountDeviceRows|otherAccountRows|deleteAccountRow|DeviceRowButton/);
  });

  it('is shown only when a shell sends the row: a browser gets nothing', () => {
    expect(accountSection).toMatch(/<Show when=\{deleteAccountRow\(\)\}>/);
  });

  it('reads as destructive, in the TEXT token, at the touch floor', () => {
    const rule = CSS.slice(CSS.indexOf('.device-row-danger {'), CSS.indexOf('}', CSS.indexOf('.device-row-danger {')));
    expect(rule).toMatch(/color:\s*var\(--error-text\)/);
    expect(rule).toMatch(/min-height:\s*44px/);
  });
});
