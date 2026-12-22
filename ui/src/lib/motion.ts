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
 * Whether Note web may move things: one answer for all of its motion.
 * Animations are on by default on every phone, and a toggle in Settings
 * turns them off.
 *
 * Motion is allowed when this device's Animations setting is on (Settings,
 * Appearance; stores/settings) and the system does not ask for less motion.
 * The system's "reduce motion" wins over the setting.
 *
 * Every path that moves something asks `motionAllowed()`: the note window
 * (lib/noteWindowTransition), the grid's cards sliding and landing in a drag
 * (lib/flip, NotesView), a list's rows settling (ChecklistNoteEditor), a
 * board's columns paging (BoardEditor). What the stylesheet moves follows
 * `html[data-motion="off"]` (index.css), which `applyMotion` keeps in step.
 *
 * Only Solid is imported here, so the store and every moving part can import
 * it without a cycle.
 */
import { createSignal } from 'solid-js';

const REDUCE = '(prefers-reduced-motion: reduce)';

/** The attribute on <html> that the stylesheet keys off: "off" while motion is not allowed. */
export const MOTION_ATTR = 'data-motion';

/** Bumped when the system's setting changes, so a page showing it (Settings) follows. */
const [systemChanged, bumpSystem] = createSignal(0);

/** This device's Animations setting: stores/settings hands it over as it loads. On until then. */
let animationsSetting: () => boolean = () => true;

export function useAnimationsSetting(get: () => boolean): void {
  animationsSetting = get;
}

/** Whether the system asks for less motion (its "reduce motion" setting). Read afresh each time. */
export function systemReducesMotion(): boolean {
  systemChanged();
  return typeof matchMedia === 'function' && matchMedia(REDUCE).matches;
}

/** Whether Note web may move things now. */
export function motionAllowed(): boolean {
  return animationsSetting() && !systemReducesMotion();
}

/** Put `data-motion="off"` on <html> while motion is not allowed, and take it off when it is. */
export function applyMotion(root: Element | null | undefined = typeof document !== 'undefined' ? document.documentElement : null): void {
  if (!root || typeof root.setAttribute !== 'function') return;
  if (motionAllowed()) root.removeAttribute(MOTION_ATTR);
  else root.setAttribute(MOTION_ATTR, 'off');
}

let following = false;

/** Follow the system's setting as it changes: `then` runs after each change (once wired, on). */
export function followSystemMotion(then: () => void): void {
  if (following || typeof matchMedia !== 'function') return;
  const query = matchMedia(REDUCE);
  if (typeof query.addEventListener !== 'function') return;
  following = true;
  query.addEventListener('change', () => {
    bumpSystem((n) => n + 1);
    then();
  });
}
