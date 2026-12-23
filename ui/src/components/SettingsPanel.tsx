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

import { Component, createEffect, createMemo, createSignal, on, onMount, onCleanup, For, Match, Show, Switch } from 'solid-js';
import ExportDialog from './ExportDialog';
import { buildInfo } from '../lib/buildInfo';
import { isAndroidShell, isIosShell } from '../lib/offlineShell';
import ImportDialog from './ImportDialog';
import { settingsStore, Theme, EditorMode, NoteLayout } from '../stores/settings';
import { systemReducesMotion } from '../lib/motion';
import { apiRequest } from '../lib/apiClient';
import { notesStore } from '../stores/notes';
import { notebooksStore } from '../stores/notebooks';
import { chooseDefaultEditorMode, setEditorModePerDevice } from '../stores/defaultEditorMode';
import { authStore, getBillingUrl, getAccountUrl } from '../stores/auth';
import { FAMILY_COPY, SCANNER_ROW, aboutPagePath, approvedMinor, googleScannerBarred, growUp, mayGrowUp, mayRegisterPush } from '../lib/family';
import { LEGAL_NOTICE_URL, PRIVACY_POLICY_URL, US_PRIVACY_NOTICE_URL, regionalInformationUrl } from '../lib/legalLinks';
import { confirmAction } from './ConfirmDialog';
import { sharesInboxStore, type BlockedSender } from '../stores/sharesInbox';
import { BLOCKED_PEOPLE, addressToBlock, blockedListView, inListOrder, listAsKnown, readAfterAction, type BlockedListRead, type Settled } from '../lib/blockedPeople';
import { sizeText } from '../lib/backupFiles';
import { clearKeptFiles, keptBytes } from '../lib/fileCache';
import { exportBackup } from '../lib/backupExport';
import { remindersStore } from '../stores/reminders';
import { askShellForNotifications, checkVermont, isVermontMinor, MINOR_PUSH_KINDS, setVermontPreferences, type MinorPushKind } from '../lib/vermont';
import { requestNotificationPermission } from '../lib/reminderSchedule';
import { ensurePushSubscription } from '../lib/webPush';
import { language, localeTag, t } from '../lib/i18n';
import { Marked } from '../lib/i18n/Marked';

interface Props {
  onClose: () => void;
}

/** Quota envelope + live usage (GET /api/v1/quota). Mirrors the mobile
 *  clients' usage read; shows free users how close they are to the
 *  note and storage caps. */
interface QuotaUsage {
  tier: string;
  max_notes: number;
  current_notes: number;
  remaining_notes: number;
  max_attachment_bytes: number;
  current_attachment_bytes: number;
  remaining_attachment_bytes: number;
  sharing_enabled: boolean;
  reminders_enabled: boolean;
}

/** Server-side notification preferences (GET/PUT
 *  /api/v1/notifications/preferences). Plain booleans with documented
 *  defaults (push on, email off), so a partial PUT of just the flipped
 *  field is the intended shape. */
/** How often the panel asks again while it says Note is catching up. */
const TIER_SYNC_RECHECK_MS = 15_000;

interface NotificationPrefs {
  reminders_push: boolean;
  shared_notes_push: boolean;
  email_enabled: boolean;
  reminders_email: boolean;
  shared_notes_email: boolean;
  /** The kinds a minor whose device is in Vermont turned on. */
  minor_pushes_on?: string[];
  /** Any of the account's registrations marked in Vermont. */
  vermont?: boolean;
}

/** The two kinds' rows, as the usual switches name them. */
const KIND_ROWS: Record<MinorPushKind, { name: () => string; desc: () => string }> = {
  reminders: { name: () => t('common.reminders'), desc: () => t('settings.notifyRemindersDesc') },
  shared_notes: { name: () => t('settings.notifySharedNotes'), desc: () => t('settings.notifySharedNotesDesc') },
};

/** A theme's button. */
function themeName(theme: Theme): string {
  switch (theme) {
    case 'system': return t('settings.themeSystem');
    case 'light': return t('settings.themeLight');
    case 'dark': return t('settings.themeDark');
  }
}

/** A layout's button. */
function layoutName(layout: NoteLayout): string {
  return layout === 'list' ? t('settings.layoutList') : t('settings.layoutGrid');
}

/** Where a guardian-managed account's holder can write when asking the guardian isn't safe. */
const ABUSE_ADDRESS = 'abuse@mail.pingolin.com';

const SettingsPanel: Component<Props> = (props) => {
  // Constant for the life of the bundle, so read once, not per render. Its
  // label is read where it is shown, so a build with no identity says so in
  // the language shown.
  const build = buildInfo();
  const [displayName, setDisplayName] = createSignal('');
  /** What auth said to "I'm 18 now", when it refused. */
  const [growUpLine, setGrowUpLine] = createSignal<string | null>(null);
  const [recoveryEmail, setRecoveryEmail] = createSignal<string | null>(null);
  const [recoveryVerified, setRecoveryVerified] = createSignal(false);
  const [prefs, setPrefs] = createSignal<NotificationPrefs | null>(null);
  const [originalName, setOriginalName] = createSignal('');
  const [saving, setSaving] = createSignal(false);
  const [saved, setSaved] = createSignal(false);
  const [exporting, setExporting] = createSignal(false);
  // Why a signal and not an alert(): see the shellSave branch in lib/backupExport.ts.
  const [exportError, setExportError] = createSignal('');
  // Opt-in: a blank passphrase keeps the readable file, which is what you want
  // when another app has to import it.
  const [backupPassphrase, setBackupPassphrase] = createSignal('');
  /** Export with the files, as a .zip (lib/backupFiles.ts). */
  const [exportFiles, setExportFiles] = createSignal(true);
  /** How far packing the files has got, while it runs. */
  const [exportProgress, setExportProgress] = createSignal('');
  /** What the files kept for offline come to (lib/fileCache). */
  const [keptSize, setKeptSize] = createSignal(0);
  onMount(() => { void keptBytes().then(setKeptSize); });
  const clearKept = async () => {
    await clearKeptFiles();
    setKeptSize(await keptBytes());
  };
  // Export and import each open a dialog rather than living inline: a
  // permanent passphrase field in the Data section would ask a question
  // nobody had asked yet, and import would navigate away to a whole page.
  const [exportOpen, setExportOpen] = createSignal(false);
  const [importOpen, setImportOpen] = createSignal(false);
  const [quota, setQuota] = createSignal<QuotaUsage | null>(null);
  // Whether the quota fetch has answered, and how. Until it has, the usage
  // section shows nothing rather than a guess.
  const [quotaState, setQuotaState] = createSignal<'loading' | 'ok' | 'error'>('loading');
  const [blocks, setBlocks] = createSignal<BlockedSender[]>([]);
  const [blocksRead, setBlocksRead] = createSignal<BlockedListRead>('loading');

  /**
   * One source for the plan this panel describes: what auth says the account
   * holds, and this is the only place the tier is stated at all. Keying the
   * plan row off the quota fetch's `tier` instead would, while that request
   * is pending or failed, render the Free plan name with an Upgrade button
   * for a paying customer. A missing answer is not a free tier; it is "not
   * loaded yet".
   */
  const isPaid = () => authStore.subscriptionTier() === 'Premium';
  /** The note server keeps a copy of the tier: seconds on a pod, five minutes
   *  at most if an invalidation is lost. So right after a plan
   *  change its quota answer can lag the account. Say so instead of presenting
   *  two tiers at once. */
  const tierSyncing = createMemo(() => {
    const q = quota();
    if (!q) return false;
    return (q.tier === 'paid') !== isPaid();
  });

  /** A later read wins over one still on its way. A read that fails keeps what
   *  an earlier one showed: a usage that was loaded is still the best answer. */
  let quotaRead = 0;
  const loadQuota = async () => {
    const mine = ++quotaRead;
    const q = await apiRequest<QuotaUsage>('/api/v1/quota');
    if (mine !== quotaRead) return;
    if (q.success) { setQuota(q.data); setQuotaState('ok'); } else if (!quota()) { setQuotaState('error'); }
  };

  // The plan changes under this panel: Upgrade's App Store sheet opens over it.
  createEffect(on(isPaid, () => void loadQuota(), { defer: true }));

  // The line says Note is catching up, so it has to go once Note has, with
  // nobody reopening the panel to find out.
  createEffect(() => {
    if (!tierSyncing()) return;
    const timer = setInterval(() => void loadQuota(), TIER_SYNC_RECHECK_MS);
    onCleanup(() => clearInterval(timer));
  });

  onMount(async () => {
    const result = await apiRequest<any>('/api/v1/auth/me');
    if (result.success) {
      authStore.adoptPlan(result.data);
      const name = result.data.display_name || '';
      setDisplayName(name);
      setOriginalName(name);
      // Recovery address rides the same /auth/me the display name comes from (
      // no extra request), so a browser user, like a phone user, can see
      // whether they have one.
      setRecoveryEmail(result.data.recovery_email ?? null);
      setRecoveryVerified(result.data.recovery_email_verified === true);
    }
    // Notification categories: server-side (they gate pushes to every device),
    // and reachable here as well as from the native screens, so a browser user
    // can turn their own reminder pushes off.
    // A minor's page in a browser asks whether this browser is in Vermont first (lib/vermont.ts); inside the
    // apps the shell's own answer is used instead.
    if (authStore.minor() && !isIosShell() && !isAndroidShell()) await checkVermont();
    const np = await apiRequest<NotificationPrefs>('/api/v1/notifications/preferences');
    if (np.success) {
      // Before setPrefs: the view reads isVermontMinor() when prefs change.
      setVermontPreferences(np.data);
      setPrefs(np.data);
    }
    // Fetch usage for the plan/usage bars, as the Android and iOS apps do.
    await loadQuota();
    // Blocked senders (for the management section below). A list that could
    // not be read is not an empty one: the section says which it is.
    const listed = await sharesInboxStore.listBlocks();
    if (listed) setBlocks((prev) => listAsKnown(listed, prev, settled));
    setBlocksRead(listed ? 'read' : 'unread');
  });

  /** How many notes are pinned away from the current default. A pin that
   *  happens to equal the default changes nothing the user can see, so
   *  offering to reset it would be offering to fix nothing. */
  const pinnedCount = () => {
    const g = settingsStore.settings().editorMode;
    return Object.values(notebooksStore.editorModes()).filter(m => m !== g).length;
  };

  const resetPins = () => notebooksStore.resetEditorModes();

  /** Device-settings snapshot the shell pushes at document start and
   * re-pushes on resume (the Android app's device-state snapshot). Read
   * into a signal rather than at render, so the `pingolin-device-changed`
   * event that follows a resume updates an open panel: coming back from the
   * native screen is exactly when a value has just changed. Absent in a
   * browser and in shells older than the snapshot; both fall back to the
   * button. */
  interface DeviceRow { id: string; label: string; value: string; section: string }
  const readDeviceRows = (): DeviceRow[] => {
    const d = (window as { __pingolinDevice?: { rows?: DeviceRow[] } }).__pingolinDevice;
    return Array.isArray(d?.rows) ? d!.rows! : [];
  };
  const [deviceRows, setDeviceRows] = createSignal<DeviceRow[]>(readDeviceRows());
  /** Bumped with each device snapshot, so views that read it through plain functions re-check. */
  const [deviceTick, setDeviceTick] = createSignal(0);
  /**
   * The shell tags every row with the native screen it opens, and one of those
   * screens is not about this device at all.
   *
   * `account` rows (account deletion) are about the account, so rendering them
   * under the Device heading would put "delete your account" beneath the
   * sentence "These are set on this device. Changing one opens the app's own
   * settings", which describes app-lock and screenshot preferences. Same rows,
   * same handler, correct heading: `account` goes to the Account section
   * below, everything else stays here.
   */
  const deviceOnlyRows = () => deviceRows().filter(r => r.section !== 'account'
    // Google's scanner is not offered to a Child Account under 16 (lib/family),
    // so neither is its setting.
    && !(r.id === SCANNER_ROW && googleScannerBarred(authStore.minor())));
  const accountDeviceRows = () => deviceRows().filter(r => r.section === 'account');
  /**
   * The shell's `account` row is account deletion. The page names it, because
   * the shells do not say so: Android labels it "Account" and iOS "Manage", and
   * an iOS app already installed keeps its label until it updates. It goes last
   * in the Account section, away from everything reversible, and the shell
   * opens its own confirmation straight from it.
   */
  const deleteAccountRow = () => accountDeviceRows().find(r => r.id === 'account');
  const otherAccountRows = () => accountDeviceRows().filter(r => r.id !== 'account');
  /** One row, rendered identically wherever its section puts it. */
  const DeviceRowButton = (p: { row: DeviceRow }) => (
    <button class="device-row" onClick={() => openDeviceSettings(p.row.section)}>
      <span class="device-row-label">{p.row.label}</span>
      <span class="device-row-value">{p.row.value}</span>
      <svg class="device-row-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <polyline points="9 18 15 12 9 6" />
      </svg>
    </button>
  );
  onMount(() => {
    // A resume can change the shell's `vermont` too (lib/vermont.ts shellVermont): the switches follow it.
    const onChange = () => {
      setDeviceRows(readDeviceRows());
      setDeviceTick((n) => n + 1);
    };
    window.addEventListener('pingolin-device-changed', onChange);
    onCleanup(() => window.removeEventListener('pingolin-device-changed', onChange));
  });

  /**
   * Flip one notification category.
   *
   * Optimistic, then PUT only the changed field; the server COALESCEs
   * omitted ones, so sending the whole object would write columns the user
   * did not touch. On failure the toggle goes back, because a switch that
   * stays flipped after a failed write misstates what the server holds.
   */
  const setPref = async (key: keyof NotificationPrefs, value: boolean) => {
    const before = prefs();
    if (!before) return;
    setPrefs({ ...before, [key]: value });
    const r = await apiRequest('/api/v1/notifications/preferences', {
      method: 'PUT',
      body: { [key]: value },
    });
    if (!r.success) setPrefs(before);
  };

  /**
   * A minor whose device is in Vermont turns a kind on or off. Turning one on is the one time the
   * browser is asked for permission: what they asked for needs it.
   */
  const setKind = async (kind: MinorPushKind, on: boolean) => {
    const before = prefs();
    if (!before) return;
    const others = (before.minor_pushes_on ?? []).filter((k) => k !== kind);
    const next = on ? [...others, kind] : others;
    setPrefs({ ...before, minor_pushes_on: next });
    const r = await apiRequest<NotificationPrefs>('/api/v1/notifications/preferences', {
      method: 'PUT',
      body: { minor_pushes_on: next },
    });
    if (!r.success) {
      setPrefs(before);
      return;
    }
    setVermontPreferences(r.data);
    setPrefs(r.data);
    // Inside the apps the shell asks for the system permission; in a browser, the browser is asked.
    if (on && !askShellForNotifications() && (await requestNotificationPermission()) === 'granted' && mayRegisterPush(authStore.minor())) void ensurePushSubscription();
  };
  const kindOn = (kind: MinorPushKind): boolean => (prefs()?.minor_pushes_on ?? []).includes(kind);

  /** Open the native settings screen, optionally at one section. */
  const openDeviceSettings = (section?: string) => {
    const scheme = (window as { __pingolinShellSettings?: string }).__pingolinShellSettings;
    if (!scheme) return;
    window.location.href = section
      ? `${scheme}://open?section=${encodeURIComponent(section)}`
      : `${scheme}://open`;
  };

  /** The blocks and unblocks the server took on this page: a list read can add
   *  to them and never take one back (lib/blockedPeople `listAsKnown`). */
  const settled = new Map<string, Settled>();
  /** After a block or an unblock the server took: on screen at once, then the list read again. */
  const showTaken = async (address: string, blocked: boolean) => {
    settled.set(address.toLowerCase(), { blocked, address, at: new Date().toISOString() });
    setBlocks((prev) => listAsKnown(null, prev, settled));
    const listed = await sharesInboxStore.listBlocks();
    setBlocks((prev) => listAsKnown(listed, prev, settled));
    setBlocksRead((before) => readAfterAction(before, listed !== null));
  };

  const unblock = async (email: string) => {
    if (await sharesInboxStore.unblockSender(email)) await showTaken(email, false);
  };

  // "Blocked people": an address typed here is blocked like a sender blocked
  // from a note's card. The server keeps the list; it is read again after a
  // block so that the row shown is the row it stored.
  const [blockAddress, setBlockAddress] = createSignal('');
  const [blocking, setBlocking] = createSignal(false);
  const [blockFailed, setBlockFailed] = createSignal(false);
  const addressReady = () => addressToBlock(blockAddress(), blocks());
  const blockTyped = async (e: Event) => {
    e.preventDefault();
    const address = addressReady();
    if (!address || blocking()) return;
    setBlocking(true);
    setBlockFailed(false);
    try {
      // With that person's invitations not answered here: a block declines them.
      if (await sharesInboxStore.blockSender(address, undefined, notesStore.unansweredNotebooksFrom(address))) {
        setBlockAddress('');
        // The server took the block: the address is on the list, whatever the
        // list read back says.
        await showTaken(address, true);
      } else {
        setBlockFailed(true);
      }
    } finally {
      setBlocking(false);
    }
  };

  // The figure in the language's own way (1.5, 1,5): one decimal under 10 MB.
  const formatMb = (bytes: number) => {
    const digits = bytes < 10485760 ? 1 : 0;
    const n = new Intl.NumberFormat(localeTag(), { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false }).format(bytes / 1048576);
    return t('backup.sizeMb', { n });
  };
  /** Under the recovery address: the account's own address, or "your address" while it is not known. */
  const recoveryHint = () => {
    const email = authStore.user()?.email;
    return email != null ? t('settings.recoveryHint', { email }) : t('settings.recoveryHintNoEmail');
  };
  const pct = (current: number, max: number) =>
    max > 0 ? Math.min(100, Math.round((current / max) * 100)) : 0;

  /**
   * "I'm 18 now": the person accepts the Terms themselves, so the Terms are one
   * tap away in the question, and the approval ends.
   */
  const growUpNow = async () => {
    if (!(await confirmAction({
      message: FAMILY_COPY.grownUp,
      detail: FAMILY_COPY.grownUpDetail,
      link: { label: FAMILY_COPY.terms, href: 'https://pingolin.com/terms' },
      confirmLabel: FAMILY_COPY.grownUpConfirm,
    }))) return;
    setGrowUpLine(null);
    const result = await growUp();
    if (result.ok) {
      authStore.setMinor(null);
      return;
    }
    setGrowUpLine(result.message);
  };

  const saveDisplayName = async () => {
    if (displayName() === originalName()) return;
    setSaving(true);
    const result = await apiRequest('/api/v1/auth/me', {
      method: 'PATCH',
      body: { display_name: displayName() || null },
    });
    setSaving(false);
    if (result.success) {
      setOriginalName(displayName());
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    }
  };

  /**
   * Write a backup this app can read back (lib/backupExport.ts).
   *
   * `foreignOwner !== true`, not just `!deleted`. The notes store holds the
   * notes somebody has shared with you as well as your own (sync returns
   * them, and ingestion stamps `foreignOwner` from the row's user_id), and
   * they must not go into the backup file. That would be another account's
   * note content sitting in a document offered as an export of yours, and
   * restoring it does nothing useful either: the pipeline re-POSTs the
   * original id, and the server leaves an existing id with its real owner.
   *
   * `!== true` rather than `=== false` on purpose: ownership is `undefined`
   * when the app has not yet learned who it is, and dropping your notes on
   * an unknown self would be much worse than keeping a shared one.
   *
   * Resolves true when the file reached the user (or the shell took it).
   */
  const exportData = async (): Promise<boolean> => {
    setExporting(true);
    setExportError('');
    try {
      const result = await exportBackup({
        notes: notesStore.notes().filter(n => !n.deleted && n.foreignOwner !== true),
        undecryptableNoteIds: [...notesStore.undecryptableIds()].sort(),
        notebooks: notebooksStore.notebooks(),
        labelColors: notebooksStore.labelColors(),
        editorModes: notebooksStore.editorModes() as Record<string, string>,
        defaultEditorMode: notebooksStore.accountEditorMode(),
        notebookShares: notebooksStore.notebookShares(),
        reminders: remindersStore.reminders(),
      }, { passphrase: backupPassphrase(), includeFiles: exportFiles(), onProgress: setExportProgress });
      if (!result.ok) setExportError(result.error);
      return result.ok;
    } finally {
      setExportProgress('');
      setExporting(false);
    }
  };


  const handleBackdrop = (e: MouseEvent) => {
    if ((e.target as HTMLElement).classList.contains('settings-overlay')) props.onClose();
  };

  return (
    <div class="settings-overlay" onClick={handleBackdrop}>
      <div class="settings-panel">
        <div class="settings-header">
          <h2>{t('settings.title')}</h2>
          <button class="btn-icon" onClick={props.onClose}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
          </button>
        </div>

        {/* Plan: the subscription lives IN settings on every surface, the
            way track's settings shows it. The CTA follows UpgradePrompt's
            store-policy split exactly: inside a native shell the purchase
            must go through the shell (__pingolinShellUpgrade → the iOS
            StoreKit sheet / Android's read-only explainer, Apple 3.1.1,
            Play anti-steering), while a browser links the web billing page. */}
        <div class="settings-section">
          <h3>{t('settings.plan')}</h3>
          <div class="settings-plan-row">
            <span class="settings-plan-name">
              {isPaid() ? t('settings.planPremium') : t('settings.planFree')}
            </span>
            <Show
              when={(window as { __pingolinShellUpgrade?: string }).__pingolinShellUpgrade}
              /* Secondary once subscribed: managing an existing plan is
                 housekeeping, and a filled accent button would be the only one in
                 the panel, which reads as "this is the thing to do".
                 Upgrading stays primary, because on the free tier it IS. */
              fallback={
                <a
                  href={getBillingUrl()}
                  class={isPaid() ? 'btn btn-sm btn-secondary' : 'btn btn-sm btn-primary'}
                  target="_blank"
                  rel="noopener"
                >
                  {isPaid() ? t('settings.manage') : t('common.upgrade')}
                </a>
              }
            >
              {/* Paid gets an ⓘ, not a labelled button, the same split Track makes.
                  A labelled "About Premium" button would look like an action on a
                  plan the person already has; an ⓘ reads as "explain this". Free
                  keeps the words, because that IS where someone who has decided to
                  subscribe goes looking. Both open the shell sheet (iOS StoreKit /
                  Android explainer), so the handler is shared. */}
              <button
                class={isPaid() ? 'btn-icon settings-plan-info' : 'btn btn-sm btn-primary'}
                aria-label={isPaid()
                  ? t('settings.aboutPremium')
                  : t('settings.upgradeToPremium')}
                title={isPaid() ? t('settings.aboutPremium') : undefined}
                onClick={() => {
                  const scheme = (window as { __pingolinShellUpgrade?: string }).__pingolinShellUpgrade;
                  if (scheme) window.location.href = `${scheme}://open`;
                }}
              >
                <Show when={isPaid()} fallback={t('common.upgrade')}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <circle cx="12" cy="12" r="10" />
                    <line x1="12" y1="16" x2="12" y2="12" />
                    <line x1="12" y1="8" x2="12.01" y2="8" />
                  </svg>
                </Show>
              </button>
            </Show>
          </div>
          <p class="settings-check-desc">
            {isPaid()
              ? t('settings.premiumActive')
              : t('settings.premiumAdds')}
          </p>
          <Show when={tierSyncing()}>
            <p class="settings-check-desc" data-testid="plan-syncing">
              {t('settings.planSyncing')}
            </p>
          </Show>
        </div>

        {/* Account */}
        {/* In the Android shell, device-level settings (app lock, block
            screenshots, theme, push mode) cannot live in this page: the
            shell injects __pingolinShellSettings (a scheme) and intercepts
            a navigation to it by opening the native settings screen. In a
            browser the marker is absent and the row never renders. */}
        <Show when={(window as { __pingolinShellSettings?: string }).__pingolinShellSettings}>
          <div class="settings-section">
            <h3>{t('devices.title')}</h3>
            {/* Rows, not one opaque button. The shell pushes each device
                setting with its current value (window.__pingolinDevice) so
                this reads like settings rather than a door; tapping a row opens
                the native screen AT that section, because every write has to
                stay behind the native prompts: the scheme channel is
                origin-blind and must never be able to switch a protection off.

                Fallback matters: a shell that does not provide the snapshot (an
                older one, or one that failed to inject it) gets the single
                button, rather than an empty section. */}
            <Show
              when={deviceRows().length > 0}
              fallback={
                <>
                  <button class="btn btn-sm btn-secondary" onClick={() => openDeviceSettings()}>
                    {t('devices.appSettings')}
                  </button>
                  <p class="settings-check-desc">{t('devices.appSettingsHint')}</p>
                </>
              }
            >
              <div class="device-rows">
                <For each={deviceOnlyRows()}>
                  {(r) => <DeviceRowButton row={r} />}
                </For>
              </div>
              <p class="settings-check-desc">
                {t('devices.rowsHint')}
              </p>
            </Show>
          </div>
        </Show>

        <div class="settings-section">
          <h3>{t('settings.account')}</h3>

          {/* The long form of the line under the search bar. That one has to
              fit in a header and says only the consequence; this is where the
              rest of it goes: what the password holder can reach, and what
              happens when the account becomes yours. */}
          <Show when={authStore.user()?.guardian_managed}>
            <div class="guardian-managed-notice" role="note">
              <strong>{t('settings.guardianManaged')}</strong>
              <p>
                {t('settings.guardianReads')}
              </p>
              <p>
                <Marked
                  words={t('settings.guardianSteps', { address: ABUSE_ADDRESS })}
                  tags={{
                    terms: (s) => <a href="https://pingolin.com/terms" target="_blank" rel="noopener noreferrer">{s}</a>,
                    email: (s) => <a href={`mailto:${ABUSE_ADDRESS}`}>{s}</a>,
                  }}
                />
              </p>
            </div>
          </Show>

          {/* A child's account a parent approved: who approved it, the age
              group's page, and "I'm 18 now". */}
          <Show when={approvedMinor(authStore.minor()) && authStore.minor()}>
            {(minor) => (
              <div class="form-group family-approval">
                <Show when={minor().approved_by}>
                  {(name) => <p class="account-email">{FAMILY_COPY.approvedBy(name())}</p>}
                </Show>
                <Show when={aboutPagePath(minor().age_group)}>
                  {(path) => (
                    <a href={`${getAccountUrl()}${path()}`} target="_blank" rel="noopener noreferrer">
                      {FAMILY_COPY.aboutLocation}
                    </a>
                  )}
                </Show>
                <Show when={mayGrowUp(minor())}>
                  <div>
                    <button class="btn btn-sm btn-secondary" onClick={growUpNow}>{FAMILY_COPY.grownUp}</button>
                  </div>
                </Show>
                <Show when={growUpLine()}>
                  <p class="hint-text" role="status">{growUpLine()}</p>
                </Show>
              </div>
            )}
          </Show>

          {/* No tier badge beside the address: the Plan section below states the
              tier AND is the only place that can change it, and two statements of
              one fact in one panel, one of them inert, would only compete. */}
          <div class="account-row">
            <div class="account-email-block">
              <label>{t('settings.email')}</label>
              <div class="account-email">{authStore.user()?.email ?? '—'}</div>
            </div>
          </div>
          {/* Recovery address: shows a browser user whether they have one; the
              fact that matters most on the day they are locked out. Managing it
              lives on the account portal (this app must never write it: the
              recovery key and the address are one flow, and a half-completed
              change bricks the account), so this states the status and links
              there. */}
          <div class="form-group">
            <label>{t('settings.recoveryEmail')}</label>
            <div class="input-row">
              <span class="account-email">
                {recoveryEmail()
                  ? (recoveryVerified() ? recoveryEmail() : t('settings.recoveryEmailUnverified', { email: recoveryEmail()! }))
                  : t('settings.notSet')}
              </span>
              <a
                class="btn btn-sm btn-secondary"
                href={`${getAccountUrl()}/settings`}
                target="_blank"
                rel="noopener noreferrer"
              >
                {recoveryEmail() ? t('settings.manage') : t('settings.add')}
              </a>
            </div>
            <p class="settings-check-desc">
              {recoveryHint()}
            </p>
          </div>
          <div class="form-group">
            <label for="display-name">{t('settings.displayName')}</label>
            <div class="input-row">
              <input
                id="display-name"
                type="text"
                value={displayName()}
                onInput={(e) => setDisplayName(e.currentTarget.value)}
                placeholder={t('settings.displayNamePlaceholder')}
                onBlur={saveDisplayName}
              />
              <Show when={saving()}><span class="save-indicator">{t('settings.saving')}</span></Show>
              <Show when={saved()}><span class="save-indicator" style="color: #27ae60">{t('settings.saved')}</span></Show>
            </div>
            <p class="hint-text">{t('settings.displayNameHint')}</p>
          </div>

          {/* Account-scoped native rows, from the shell: empty in a browser,
              because only the shell pushes them. See deviceOnlyRows and
              deleteAccountRow above. Deletion is last and says what it is. */}
          <Show when={otherAccountRows().length > 0}>
            <div class="form-group device-rows">
              <For each={otherAccountRows()}>
                {(r) => <DeviceRowButton row={r} />}
              </For>
            </div>
          </Show>
          <Show when={deleteAccountRow()}>
            {(r) => (
              <div class="form-group">
                <button class="device-row-danger" onClick={() => openDeviceSettings(r().section)}>
                  {t('settings.deleteAccount')}
                </button>
              </div>
            )}
          </Show>
        </div>

        {/* Usage: free plan only. Gate on the tier, not on max_notes: notes are
            uncapped (-1) on both tiers, so a max_notes test would hide the
            storage meter, the one number a free user actually needs. */}
        <Show when={quotaState() === 'error' && !isPaid()}>
          <div class="settings-section">
            <h3>{t('settings.planUsage')}</h3>
            <p class="settings-check-desc">{t('settings.usageLoadFailed')}</p>
          </div>
        </Show>
        <Show when={quota() && !isPaid()}>
          <div class="settings-section">
            <h3>{t('settings.planUsage')}</h3>
            {/* Only rendered when notes are capped; -1 would read as "3 / -1". */}
            <Show when={quota()!.max_notes >= 0}>
              <div class="usage-item">
                <div class="usage-head">
                  <span class="usage-label">{t('settings.usageNotes')}</span>
                  <span class="usage-count">{quota()!.current_notes} / {quota()!.max_notes}</span>
                </div>
                <div class="usage-bar">
                  <div class="usage-bar-fill" style={{ width: `${pct(quota()!.current_notes, quota()!.max_notes)}%` }} />
                </div>
              </div>
            </Show>
            <div class="usage-item">
              <div class="usage-head">
                <span class="usage-label">{t('settings.usageStorage')}</span>
                <span class="usage-count">{formatMb(quota()!.current_attachment_bytes)} / {formatMb(quota()!.max_attachment_bytes)}</span>
              </div>
              <div class="usage-bar">
                <div class="usage-bar-fill" style={{ width: `${pct(quota()!.current_attachment_bytes, quota()!.max_attachment_bytes)}%` }} />
              </div>
            </div>
            <p class="hint-text">
              {t('settings.freePlanHint')}
            </p>
          </div>
        </Show>

        {/* Theme */}
        <div class="settings-section">
          <h3>{t('settings.appearance')}</h3>
          <div class="form-group">
            <label>{t('settings.theme')}</label>
            <div class="theme-options">
              {(['system', 'light', 'dark'] as Theme[]).map(theme => (
                <button
                  class={settingsStore.settings().theme === theme ? 'theme-btn active' : 'theme-btn'}
                  onClick={() => settingsStore.setTheme(theme)}
                >
                  {themeName(theme)}
                </button>
              ))}
            </div>
          </div>
          {/* The notes list: the staggered grid, or one column. Per device,
              like the theme above (stores/settings.ts). */}
          <div class="form-group">
            <label>{t('settings.layout')}</label>
            <div class="theme-options">
              {(['grid', 'list'] as NoteLayout[]).map((l) => (
                <button
                  class={settingsStore.settings().layout === l ? 'theme-btn active' : 'theme-btn'}
                  onClick={() => settingsStore.setLayout(l)}
                >
                  {layoutName(l)}
                </button>
              ))}
            </div>
          </div>
          {/* All of Note's motion, per device (stores/settings, lib/motion).
              When the system asks for less motion, that wins: the switch shows
              off, can't be changed, and says why. */}
          <div class="form-group">
            <label class="settings-check">
              <input
                type="checkbox"
                checked={settingsStore.settings().animations && !systemReducesMotion()}
                disabled={systemReducesMotion()}
                onChange={(e) => settingsStore.setAnimations(e.currentTarget.checked)}
              />
              <span>
                <span class="settings-check-name">{t('settings.animations')}</span>
                <Show when={systemReducesMotion()}>
                  <span class="settings-check-desc">{t('settings.animationsSystemOff')}</span>
                </Show>
              </span>
            </label>
          </div>
        </div>

        {/* Notifications: server-side, so these gate pushes to every device
            the account has, and setting them here is the same as setting them
            on a phone.

            Only the two push categories are here. The API also carries
            email_enabled / reminders_email / shared_notes_email, but the note
            server stores those without sending any email, and a switch that
            changes nothing is worse than an absent one. */}
        <Show when={(deviceTick(), prefs() && isVermontMinor())}>
          {/* A minor whose device is in Vermont: each kind off until they turn it on, none at night.
              Nothing else asks them to turn one on. */}
          <div class="settings-section" data-testid="vermont-kinds">
            <h3>{t('settings.notifications')}</h3>
            <p class="hint-text">{t('settings.vermontQuietHours')}</p>
            <For each={MINOR_PUSH_KINDS}>{(kind) => (
              <label class="settings-check">
                <input
                  type="checkbox"
                  checked={kindOn(kind)}
                  onChange={(e) => void setKind(kind, e.currentTarget.checked)}
                />
                <span>
                  <span class="settings-check-name">{KIND_ROWS[kind].name()}</span>
                  <span class="settings-check-desc">{KIND_ROWS[kind].desc()}</span>
                </span>
              </label>
            )}</For>
          </div>
        </Show>
        <Show when={(deviceTick(), prefs() && !isVermontMinor())}>
          <div class="settings-section">
            <h3>{t('settings.notifications')}</h3>
            <label class="settings-check">
              <input
                type="checkbox"
                checked={prefs()!.reminders_push}
                onChange={(e) => setPref('reminders_push', e.currentTarget.checked)}
              />
              <span>
                <span class="settings-check-name">{t('common.reminders')}</span>
                <span class="settings-check-desc">{t('settings.notifyRemindersDesc')}</span>
              </span>
            </label>
            <label class="settings-check">
              <input
                type="checkbox"
                checked={prefs()!.shared_notes_push}
                onChange={(e) => setPref('shared_notes_push', e.currentTarget.checked)}
              />
              <span>
                <span class="settings-check-name">{t('settings.notifySharedNotes')}</span>
                <span class="settings-check-desc">{t('settings.notifySharedNotesDesc')}</span>
              </span>
            </label>
            <p class="hint-text">{t('settings.notificationsHint')}</p>
          </div>
        </Show>

        {/* Editor */}
        <div class="settings-section">
          <h3>{t('settings.editor')}</h3>
          <div class="form-group">
            <label>{t('settings.defaultEditMode')}</label>
            <div class="editor-mode-options">
              <button
                class={settingsStore.settings().editorMode === 'hybrid' ? 'mode-option active' : 'mode-option'}
                onClick={() => chooseDefaultEditorMode('hybrid')}
              >
                <span class="mode-option-icon">👁</span>
                <span class="mode-option-name">{t('settings.modeHybrid')}</span>
                <span class="mode-option-desc">{t('settings.modeHybridDesc')}</span>
              </button>
              <button
                class={settingsStore.settings().editorMode === 'markdown' ? 'mode-option active' : 'mode-option'}
                onClick={() => chooseDefaultEditorMode('markdown')}
              >
                <span class="mode-option-icon">{t('settings.modeMarkdownIcon')}</span>
                <span class="mode-option-name">{t('settings.modeMarkdown')}</span>
                <span class="mode-option-desc">{t('settings.modeMarkdownDesc')}</span>
              </button>
              <button
                class={settingsStore.settings().editorMode === 'preview' ? 'mode-option active' : 'mode-option'}
                onClick={() => chooseDefaultEditorMode('preview')}
              >
                <span class="mode-option-icon">✦</span>
                <span class="mode-option-name">{t('settings.modePreview')}</span>
                <span class="mode-option-desc">{t('settings.modePreviewDesc')}</span>
              </button>
            </div>
            {/* Never says "pin": Note already has pinned notes (the badge and
                the Pinned grid section), and reusing the word for a per-note
                editor mode would make the reset button below read as if it
                unpinned the user's actual notes. */}
            <p class="hint-text">
              {t('settings.defaultEditModeHint')}
            </p>
            {/* Off, the default above is the account's, on every device; on,
                this device keeps its own (stores/defaultEditorMode). */}
            <label class="settings-check">
              <input
                type="checkbox"
                checked={settingsStore.settings().editorModePerDevice}
                onChange={(e) => setEditorModePerDevice(e.currentTarget.checked)}
              />
              <span>
                <span class="settings-check-name">{t('settings.editModePerDevice')}</span>
              </span>
            </label>
          </div>
          {/* Sits directly under the mode picker because it qualifies it:
              it only does anything in Preview, and its description refers to
              Preview by name. Below the reset-pinned-notes button, an unrelated
              maintenance action, the mode picker and the toggle that modifies
              it would be separated by something that sometimes is not even
              rendered.

              Shown regardless of the selected mode rather than only under
              Preview: Hybrid and Markdown exist to show you the syntax, so
              suppressing it there would be incoherent, and hiding the setting
              would make it unfindable for someone who has not worked out which
              mode they are in. */}
          <div class="form-group">
            <label class="settings-check">
              <input
                type="checkbox"
                checked={settingsStore.settings().interpretMarkdown}
                onChange={(e) => settingsStore.setInterpretMarkdown(e.currentTarget.checked)}
              />
              <span>
                <span class="settings-check-name">{t('settings.interpretMarkdown')}</span>
                <span class="settings-check-desc">
                  {t('settings.interpretMarkdownDesc')}
                </span>
              </span>
            </label>
          </div>
          {/* Once a note is pinned there is otherwise no way to find it: the
              pin is only visible with that note open, so a user who pinned a
              few and forgot which needs one way back. */}
          <Show when={pinnedCount() > 0}>
            <div class="form-group">
              <button class="btn btn-sm btn-secondary" onClick={resetPins}>
                {t('settings.resetEditModes', { count: pinnedCount() })}
              </button>
            </div>
          </Show>
          {/* Hidden on phones (index.css, max-width 600px): a note is
              full-screen there whichever is chosen. */}
          <div class="form-group settings-note-size">
            <label>{t('settings.defaultNoteSize')}</label>
            <div class="editor-mode-options">
              <button
                class={!settingsStore.settings().alwaysMaximize ? 'mode-option active' : 'mode-option'}
                onClick={() => settingsStore.setAlwaysMaximize(false)}
              >
                <span class="mode-option-icon">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <rect x="6" y="6" width="12" height="12" rx="1.5"/>
                  </svg>
                </span>
                <span class="mode-option-name">{t('settings.sizeCompact')}</span>
                <span class="mode-option-desc">{t('settings.sizeCompactDesc')}</span>
              </button>
              <button
                class={settingsStore.settings().alwaysMaximize ? 'mode-option active' : 'mode-option'}
                onClick={() => settingsStore.setAlwaysMaximize(true)}
              >
                <span class="mode-option-icon">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <rect x="3" y="3" width="18" height="18" rx="2"/>
                    <path d="M9 9h6v6H9z" opacity="0.35"/>
                  </svg>
                </span>
                <span class="mode-option-name">{t('settings.sizeMaximized')}</span>
                <span class="mode-option-desc">{t('settings.sizeMaximizedDesc')}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Data */}
        <div class="settings-section">
          <h3>{t('settings.data')}</h3>
          <div class="settings-buttons">
            <button class="btn btn-sm btn-secondary" onClick={() => setExportOpen(true)}>
              {t('backup.exportMyData')}
            </button>
            {/* A real <button>, not an <a class="btn"> pointing at /import.
                An anchor does not pick up the button box model, so the pair
                would render as two visibly different controls. */}
            <button class="btn btn-sm btn-secondary" onClick={() => setImportOpen(true)}>
              {t('importer.importNotes')}
            </button>
          </div>
          <p class="hint-text">
            {t('settings.dataHint')}
          </p>
          {/* The files seen here, kept for offline (lib/fileCache). */}
          <Show when={keptSize() > 0}>
            <div class="settings-kept">
              <span>{t('settings.filesKeptOffline', { size: sizeText(keptSize()) })}</span>
              <button class="btn btn-sm btn-secondary" onClick={() => void clearKept()}>{t('settings.clearKeptFiles')}</button>
            </div>
          </Show>
        </div>

        {/* Blocked people. ALWAYS shown, with a field to add an address, so
            there is somewhere to say "not from this person" before they have
            shared a note. The wording lives in lib/blockedPeople. */}
        <div class="settings-section">
          <h3>{BLOCKED_PEOPLE.title}</h3>
          <p class="hint-text">{BLOCKED_PEOPLE.description}</p>
          <form class="form-group" onSubmit={blockTyped}>
            <label for="block-address">{BLOCKED_PEOPLE.fieldLabel}</label>
            <div class="input-row">
              <input
                id="block-address"
                type="email"
                autocomplete="off"
                autocapitalize="off"
                spellcheck={false}
                value={blockAddress()}
                onInput={(e) => { setBlockAddress(e.currentTarget.value); setBlockFailed(false); }}
              />
              <button type="submit" class="btn btn-sm btn-secondary" disabled={!addressReady() || blocking()}>
                {BLOCKED_PEOPLE.block}
              </button>
            </div>
            <Show when={blockFailed()}>
              <p class="hint-text" role="alert">{t('common.tryAgainConnection')}</p>
            </Show>
          </form>
          <Show when={blocks().length > 0} fallback={
            <Switch>
              <Match when={blockedListView(blocks().length, blocksRead()) === 'nobody'}>
                <p class="hint-text">{BLOCKED_PEOPLE.empty}</p>
              </Match>
              <Match when={blockedListView(blocks().length, blocksRead()) === 'unread'}>
                <p class="hint-text" role="alert">{t('common.tryAgainConnection')}</p>
              </Match>
            </Switch>
          }>
            <For each={inListOrder(blocks())}>
              {(b) => (
                <div class="blocked-sender-row">
                  <span class="blocked-sender-email" title={b.blocked_email}>{b.blocked_email}</span>
                  <button
                    class="btn btn-sm btn-secondary"
                    aria-label={t('blocked.unblockAddress', { email: b.blocked_email })}
                    onClick={() => unblock(b.blocked_email)}
                  >
                    {BLOCKED_PEOPLE.unblock}
                  </button>
                </div>
              )}
            </For>
            <p class="hint-text">
              {t('blocked.unblockHint')}
            </p>
          </Show>
        </div>

        {/* About: a "Version" and a "Build" row, the same pattern as the
            Track iOS app's settings. Both halves are baked
            into the JavaScript that is actually running, so this row reports
            what you are looking at rather than what the server would hand out
            (the service worker can be serving a bundle several deploys old).
            The full sha is on the `title`, for quoting into git. */}
        <div class="settings-section">
          <h3>{t('settings.about')}</h3>
          <div class="settings-about-row">
            <span class="settings-about-label">{t('settings.build')}</span>
            <span class="settings-about-value" title={build.commit ?? t('settings.notBuiltByCi')}>{build.label}</span>
          </div>
          {/* The Privacy Policy, and its US notice at collection straight from
              the settings, as California's rules ask of an app (lib/legalLinks).
              Everywhere: the apps open pingolin.com in the browser. */}
          <a class="settings-about-link" href={PRIVACY_POLICY_URL} target="_blank" rel="noopener noreferrer">
            {t('settings.privacyPolicy')}
          </a>
          <a class="settings-about-link" href={US_PRIVACY_NOTICE_URL} target="_blank" rel="noopener noreferrer">
            {t('settings.usPrivacyNotice')}
          </a>
          {/* The legal notice (Impressum, DDG section 5): one page, the same for every reader. */}
          <a class="settings-about-link" href={LEGAL_NOTICE_URL} target="_blank" rel="noopener noreferrer">
            {t('settings.legalNotice')}
          </a>
          {/* Regional information: what a country's own rules ask to be reachable
              from the app (Australia's online safety codes, India's Grievance
              Officer), in the page's language where the website has it. */}
          <a class="settings-about-link" href={regionalInformationUrl(language())} target="_blank" rel="noopener noreferrer">
            {t('settings.regionalInformation')}
          </a>
          {/* The build's own list (vite-licenses.ts). Browsers only: the apps
              have a licences screen of their own that opens it, and in them a
              page with no way back would strand the user (iOS has no back
              button; Android's back leaves the app from a page without
              __pingolinBack). */}
          <Show when={!isAndroidShell() && !isIosShell()}>
            <a class="settings-about-link" href={language() === 'en' ? '/licenses.html' : `/licenses-${language()}.html`} target="_blank" rel="noopener noreferrer">
              {t('settings.openSourceLicenses')}
            </a>
          </Show>
        </div>
      </div>

      <Show when={exportOpen()}>
        <ExportDialog
          exporting={exporting()}
          passphrase={backupPassphrase()}
          onPassphrase={setBackupPassphrase}
          error={exportError()}
          hasFiles={notesStore.notes().some(n => !n.deleted && n.foreignOwner !== true && n.hasAttachments)}
          includeFiles={exportFiles()}
          onIncludeFiles={setExportFiles}
          progress={exportProgress()}
          onCancel={() => { setExportError(''); setExportOpen(false); }}
          onExport={async () => {
            // Only close on success: a failure has a message to show, and
            // closing over it would make the shell's export fail silently.
            if (await exportData()) setExportOpen(false);
          }}
        />
      </Show>

      <Show when={importOpen()}>
        <ImportDialog onClose={() => setImportOpen(false)} />
      </Show>
    </div>
  );
};

export default SettingsPanel;
