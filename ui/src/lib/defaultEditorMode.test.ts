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
import { onAccountDefault, onChoice, onPerDevice } from './defaultEditorMode';

/** The account's default editor mode, and a device that keeps its own. */

const follows = (mode: 'hybrid' | 'markdown' | 'preview') => ({ mode, perDevice: false });
const ownOnly = (mode: 'hybrid' | 'markdown' | 'preview') => ({ mode, perDevice: true });

describe("the account's default, read", () => {
  it('a device that follows it takes it', () => {
    expect(onAccountDefault('hybrid', false, follows('preview'))).toEqual({ device: 'hybrid' });
    expect(onAccountDefault('markdown', true, follows('hybrid'))).toEqual({ device: 'markdown' });
  });

  it('nothing changes when the device already uses it', () => {
    expect(onAccountDefault('hybrid', true, follows('hybrid'))).toEqual({});
  });

  it('a device that keeps its own ignores it', () => {
    expect(onAccountDefault('hybrid', true, ownOnly('markdown'))).toEqual({});
    expect(onAccountDefault(null, true, ownOnly('markdown'))).toEqual({});
  });

  it("a device's chosen mode gives an empty account default its first value, once the server's list is read", () => {
    expect(onAccountDefault(null, true, follows('hybrid'))).toEqual({ account: 'hybrid' });
    expect(onAccountDefault(null, true, follows('markdown'))).toEqual({ account: 'markdown' });
    // Not from this device's copy of the list alone: the server's may hold one.
    expect(onAccountDefault(null, false, follows('hybrid'))).toEqual({});
  });

  it('Preview, which nobody chose, never gives the account its default', () => {
    expect(onAccountDefault(null, true, follows('preview'))).toEqual({});
  });
});

describe('a default chosen in Settings', () => {
  it("is the account's and this device's", () => {
    expect(onChoice('markdown', follows('hybrid'))).toEqual({ device: 'markdown', account: 'markdown' });
    // Preview chosen is a choice: it is written like any other.
    expect(onChoice('preview', follows('hybrid'))).toEqual({ device: 'preview', account: 'preview' });
  });

  it('is only this device\'s when it keeps its own', () => {
    expect(onChoice('markdown', ownOnly('hybrid'))).toEqual({ device: 'markdown' });
  });
});

describe('"Use a different default on this device"', () => {
  it('ticked, the device keeps the mode it uses now', () => {
    expect(onPerDevice(true, 'hybrid', ownOnly('hybrid'))).toEqual({});
  });

  it("unticked, it takes the account's default again", () => {
    expect(onPerDevice(false, 'hybrid', follows('markdown'))).toEqual({ device: 'hybrid' });
  });

  it("unticked with no account default, its own chosen mode becomes the account's", () => {
    expect(onPerDevice(false, null, follows('markdown'))).toEqual({ account: 'markdown' });
    expect(onPerDevice(false, null, follows('preview'))).toEqual({});
  });
});
