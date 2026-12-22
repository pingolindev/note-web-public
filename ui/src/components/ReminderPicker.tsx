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

import { Component, createSignal, For, onMount, Show } from 'solid-js';
import { remindersStore, Reminder } from '../stores/reminders';
import { isFull, readPlanNumbers, reminderLine, reminderRefusal, type PlanNumbers, type ReminderLine } from '../lib/freePlan';
import { presets, requestNotificationPermission, fireLocal, formatReminder } from '../lib/reminderSchedule';
import { notesStore } from '../stores/notes';
import { ensurePushSubscription } from '../lib/webPush';
import { mayRegisterPush } from '../lib/family';
import { authStore } from '../stores/auth';
import UpgradePrompt from './UpgradePrompt';
import { keepKeyboardOnTouch } from '../lib/keepKeyboard';
import { isAndroidShell, isIosShell } from '../lib/offlineShell';
import { apiRequest } from '../lib/apiClient';
import { alreadyAsked, askShellForNotifications, checkVermont, isVermontMinor, knownKindsOn, markAsked, setVermontPreferences } from '../lib/vermont';
import { t } from '../lib/i18n';

interface Props {
  noteId: string;
  existing: Reminder | undefined;
  onClose: () => void;
}

/** Format a Date for a <input type="datetime-local"> default value. */
function toLocalInputValue(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * Before a reminder is set (this picker's, or a board card's): what it needs
 * to be heard. A minor's page first learns whether this device is in Vermont
 * and which kinds are on (lib/vermont.ts). There, with reminders off, nothing
 * asks for permission (2449d(a)(2)(B)): the answer is true when the page
 * should say once that reminders need notifications, after the reminder is set.
 */
export async function prepareReminderNotifications(): Promise<boolean> {
  if (authStore.minor()) {
    // In a browser only: inside the apps the shell's own answer is used (lib/vermont.ts shellVermont).
    if (!isIosShell() && !isAndroidShell()) await checkVermont();
    const p = await apiRequest<{ minor_pushes_on?: string[]; vermont?: boolean }>('/api/v1/notifications/preferences');
    if (p.success) setVermontPreferences(p.data);
  }
  if (isVermontMinor() && !knownKindsOn().includes('reminders')) {
    return !alreadyAsked('reminders');
  }
  // Request notification permission on first use so the eventual firing isn't silent.
  await requestNotificationPermission();
  // Opportunistically register a Web Push subscription so the reminder
  // fires even when this tab isn't open. Non-fatal if it fails.
  // Not while the account waits for a parent (lib/family mayRegisterPush).
  if (mayRegisterPush(authStore.minor())) ensurePushSubscription().catch(() => {});
  return false;
}

const ReminderPicker: Component<Props> = (props) => {
  const [customOpen, setCustomOpen] = createSignal(false);
  const defaultDate = () => {
    const d = new Date();
    d.setMinutes(d.getMinutes() + 30);
    d.setSeconds(0, 0);
    return d;
  };
  const [customValue, setCustomValue] = createSignal(toLocalInputValue(defaultDate()));
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  // A 402: the free plan's reminders are all waiting (its line says how many
  // it keeps), or a server from before them gates reminders to Premium. The
  // upgrade prompt, rather than a bare error string.
  const [upgrade, setUpgrade] = createSignal(false);
  const [refusedLine, setRefusedLine] = createSignal<ReminderLine | null>(null);
  /** The free plan's numbers (lib/freePlan): one line while there is room, the upgrade prompt once there is none. */
  const [plan, setPlan] = createSignal<PlanNumbers | null>(null);
  onMount(() => { void readPlanNumbers().then(setPlan); });
  /** What the bell says about the plan. Moving the note's reminder never counts as one more. */
  const planLine = () => refusedLine() ?? reminderLine(plan(), { moving: !!props.existing });
  const full = () => upgrade() || isFull(planLine());
  const countLine = () => {
    const line = planLine();
    return line?.kind === 'count' ? line : null;
  };
  const fullWords = () => {
    const line = planLine();
    return line?.kind === 'full' ? t('reminders.freeFull', { max: line.max }) : t('reminders.premiumOnly');
  };
  /** The once-only line for a Vermont minor who set a reminder with reminders off. */
  const [needsNotifications, setNeedsNotifications] = createSignal(false);

  const handleFire = (r: Reminder) => {
    const n = notesStore.notes().find(x => x.id === r.itemId);
    fireLocal(r, n, () => {
      // Clicking the notification just focuses the window, opening the note
      // from the service worker context isn't wired; users can find it in the
      // Reminders view. Mark as fired locally so it doesn't replay.
      remindersStore.markFiredLocal(r.id);
    });
    remindersStore.markFiredLocal(r.id);
  };

  const setReminder = async (date: Date) => {
    if (date.getTime() <= Date.now()) {
      setError(t('reminders.pickFutureTime'));
      return;
    }
    setBusy(true);
    setError(null);
    const ask = await prepareReminderNotifications();
    // The new reminder takes the existing one's place in the same step
    // (stores/reminders `replaces`): refused, the existing one stays set.
    const result = await remindersStore.create(props.noteId, date, handleFire, { replaces: props.existing?.id });
    setBusy(false);
    if (result && 'error' in result) {
      if (result.status === 402) {
        setRefusedLine(reminderRefusal(result.error_code, result.quota));
        setUpgrade(true);
      } else {
        setError(result.error);
      }
      return;
    }
    if (ask) {
      // Asked once on this device, whatever they answer; the reminder stays either way.
      markAsked('reminders');
      setNeedsNotifications(true);
      return;
    }
    props.onClose();
  };

  /** "Turn on": reminders only (every other kind stays as it is), then the permission they now need. */
  const turnOnReminders = async () => {
    setBusy(true);
    const on = [...new Set([...knownKindsOn(), 'reminders'])];
    const r = await apiRequest<{ minor_pushes_on?: string[]; vermont?: boolean }>('/api/v1/notifications/preferences', {
      method: 'PUT',
      body: { minor_pushes_on: on },
    });
    if (r.success) setVermontPreferences(r.data);
    // Inside the apps the shell asks for the system permission; in a browser, the browser is asked.
    if (r.success && !askShellForNotifications()
      && (await requestNotificationPermission()) === 'granted' && mayRegisterPush(authStore.minor())) {
      ensurePushSubscription().catch(() => {});
    }
    setBusy(false);
    props.onClose();
  };

  const clearReminder = async () => {
    if (!props.existing) return;
    setBusy(true);
    await remindersStore.delete(props.existing.id);
    setBusy(false);
    props.onClose();
  };

  return (
    // A touch on a preset keeps the keyboard up (keepKeyboardOnTouch): the
    // reminder is set and the person goes on typing.
    <div class="reminder-picker" onClick={(e) => e.stopPropagation()} onPointerDown={keepKeyboardOnTouch}>
      <div class="reminder-picker-header">
        <span>{t('reminders.remindMe')}</span>
        <button class="btn-icon" onClick={props.onClose} title={t('common.close')}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>
      </div>

      <Show when={props.existing}>
        <div class="reminder-picker-current">
          {t('reminders.currently', { when: formatReminder(props.existing!.triggerAt) })}
        </div>
      </Show>

      <Show when={full()}>
        <UpgradePrompt message={fullWords()} />
      </Show>

      <Show when={needsNotifications()}>
        <div class="reminder-picker-current" data-testid="reminders-need-notifications">
          {t('reminders.needNotifications')}
        </div>
        <button class="reminder-preset" disabled={busy()} onClick={() => void turnOnReminders()}>{t('reminders.turnOn')}</button>
        <button class="reminder-preset" disabled={busy()} onClick={props.onClose}>{t('common.notNow')}</button>
      </Show>

      <Show when={!full() && !needsNotifications()}>
      <Show when={countLine()}>
        {(line) => (
          <div class="reminder-picker-current" data-testid="reminder-plan-line">
            {t('reminders.freeUsed', { used: line().used, max: line().max })}
          </div>
        )}
      </Show>
      <For each={presets}>
        {(preset) => {
          const date = preset.compute();
          return (
            <Show when={date}>
              <button
                class="reminder-preset"
                disabled={busy()}
                onClick={() => setReminder(date!)}
              >
                <span class="reminder-preset-label">{preset.label}</span>
                <span class="reminder-preset-time">{formatReminder(date!.toISOString())}</span>
              </button>
            </Show>
          );
        }}
      </For>

      <Show when={!customOpen()}>
        <button class="reminder-preset" disabled={busy()} onClick={() => setCustomOpen(true)}>
          {t('reminders.pickDateTime')}
        </button>
      </Show>

      <Show when={customOpen()}>
        <div class="reminder-custom">
          <input
            type="datetime-local"
            value={customValue()}
            onInput={(e) => setCustomValue(e.currentTarget.value)}
          />
          <button
            class="btn btn-sm"
            disabled={busy() || !customValue()}
            onClick={() => {
              const d = new Date(customValue());
              if (isNaN(d.getTime())) { setError(t('reminders.invalidDate')); return; }
              setReminder(d);
            }}
          >{t('reminders.set')}</button>
        </div>
      </Show>

      <Show when={props.existing}>
        <button class="reminder-preset reminder-preset-danger" disabled={busy()} onClick={clearReminder}>
          {t('reminders.remove')}
        </button>
      </Show>
      </Show>

      <Show when={error()}>
        <div class="reminder-error">{error()}</div>
      </Show>
    </div>
  );
};

export default ReminderPicker;
