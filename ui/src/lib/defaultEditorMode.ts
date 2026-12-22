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
 * The default editor mode: one for the account, on every
 * device, unless a device keeps its own: a checkbox in
 * Settings, off by default, keeps the default per device, and
 * while it is off the account's default holds on all devices.
 *
 * The rule, with no storage, the same on the web, Android and iOS:
 *  - The account's default is `defaultEditorMode` in the encrypted metadata item
 *    (item_type = 10), beside the per-note pins.
 *  - A device's default is the mode it uses. It follows the account's, keeping
 *    a copy of it for the first paint and a locked page, unless the device keeps
 *    its own ("Use a different default on this device", off by default).
 *  - A note's pin comes first; it is set and dropped against the device's
 *    default (lib/editorModeOverrides).
 *  - The account has no default until a first choice. A device whose default is
 *    Hybrid or Markdown chose it (Preview is what nobody chose), so it gives the
 *    account an empty default once the server's list has been read; Preview
 *    never does.
 */

import type { EditorMode } from './editorModeOverrides';

/** What a device holds: the default it uses, and whether that is its own. */
export interface DeviceDefault {
  mode: EditorMode;
  perDevice: boolean;
}

/** What to change: the device's default, the account's, or both. */
export interface DefaultChange {
  device?: EditorMode;
  account?: EditorMode;
}

/** A mode only a choice can have set (the built-in default is Preview). */
const chosen = (mode: EditorMode): boolean => mode !== 'preview';

/**
 * The account's default was read: from this device's copy of the list, or
 * (`fromServer`) from the server's, read this session.
 */
export function onAccountDefault(account: EditorMode | null, fromServer: boolean, device: DeviceDefault): DefaultChange {
  if (device.perDevice) return {};
  if (account) return account === device.mode ? {} : { device: account };
  return fromServer && chosen(device.mode) ? { account: device.mode } : {};
}

/** A default chosen in Settings: this device's own, or the account's. */
export function onChoice(mode: EditorMode, device: DeviceDefault): DefaultChange {
  return device.perDevice ? { device: mode } : { device: mode, account: mode };
}

/**
 * The box changed. Ticked, the device keeps the mode it uses now and goes its
 * own way from there. Unticked, it follows the account again: the account's
 * default when there is one, else its own chosen one becomes the account's.
 */
export function onPerDevice(perDevice: boolean, account: EditorMode | null, device: DeviceDefault): DefaultChange {
  if (perDevice) return {};
  return onAccountDefault(account, true, { mode: device.mode, perDevice: false });
}
