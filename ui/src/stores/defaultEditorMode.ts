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
 * The default editor mode between this device's settings and the account's
 * metadata item (the rule: lib/defaultEditorMode). Imported by App.tsx, so it
 * hears the account's default from the first read of the list on.
 */

import { settingsStore } from './settings';
import { notebooksStore } from './notebooks';
import { onAccountDefault, onChoice, onPerDevice, type DefaultChange } from '../lib/defaultEditorMode';
import type { EditorMode } from '../lib/editorModeOverrides';

const device = () => ({
  mode: settingsStore.settings().editorMode,
  perDevice: settingsStore.settings().editorModePerDevice,
});

function apply(change: DefaultChange): void {
  if (change.device) settingsStore.setEditorMode(change.device);
  if (change.account) notebooksStore.setAccountEditorMode(change.account);
}

notebooksStore.onAccountEditorMode((mode, fromServer) => apply(onAccountDefault(mode, fromServer, device())));

/** A default chosen in Settings. */
export function chooseDefaultEditorMode(mode: EditorMode): void {
  apply(onChoice(mode, device()));
}

/** "Use a different default on this device", ticked or not. */
export function setEditorModePerDevice(perDevice: boolean): void {
  settingsStore.setEditorModePerDevice(perDevice);
  apply(onPerDevice(perDevice, notebooksStore.accountEditorMode(), device()));
}
