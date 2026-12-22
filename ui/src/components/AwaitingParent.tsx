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

import { Component, Show, createEffect, createSignal, on, onCleanup, onMount } from 'solid-js';
import { authStore, getAccountUrl } from '../stores/auth';
import { signOutInShell } from '../lib/shellSignOut';
import {
  FAMILY_COPY,
  aboutPagePath,
  askAParent,
  codeComplete,
  formatCode,
  redeemCode,
} from '../lib/family';
import ExportDialog from './ExportDialog';
import { exportBackup, type BackupSource } from '../lib/backupExport';
import { notesToSave, notesWithFiles, readOwnBackup } from '../lib/saveMyNotes';

/**
 * A child's account no parent has approved yet: this one screen instead of the
 * notes. "Ask a parent" emails a parent; "I have a code" takes the code a parent
 * handed over in person, and a right one approves the account there and then,
 * so the notes take this screen's place.
 *
 * An account whose approval was withdrawn, or ran out, is back here, and auth
 * deletes it 60 days later. When it has notes, "Save my notes" saves them with
 * the export Settings uses (lib/saveMyNotes.ts). Nothing else of the notes is
 * offered here: no writing, sharing or invitations.
 */
const AwaitingParent: Component = () => {
  const [open, setOpen] = createSignal<'ask' | 'code' | null>(null);
  const [email, setEmail] = createSignal('');
  const [code, setCode] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  const [line, setLine] = createSignal<string | null>(null);

  // What "Save my notes" saves, read once this page holds the keys. Null until
  // it is read, or when the read failed: then it is tried again when the page
  // is shown again or the network comes back.
  const [saved, setSaved] = createSignal<BackupSource | null>(null);
  const [saveOpen, setSaveOpen] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const [passphrase, setPassphrase] = createSignal('');
  const [withFiles, setWithFiles] = createSignal(true);
  const [saveError, setSaveError] = createSignal('');
  const [saveProgress, setSaveProgress] = createSignal('');

  const keysHere = () => (authStore.keysLoaded() && !authStore.keysUnavailable() ? authStore.user()?.id ?? null : null);
  let reading = false;
  const read = async () => {
    const account = keysHere();
    if (reading || !account) return;
    reading = true;
    let source: BackupSource | null = null;
    try {
      source = await readOwnBackup();
    } catch {
      source = null;
    } finally {
      reading = false;
    }
    // Only for the account it was read for; another one signed in since reads its own.
    if (keysHere() === account) setSaved(source);
    else void read();
  };
  createEffect(on(keysHere, (account) => {
    setSaved(null);
    if (account) void read();
  }));
  const readAgain = () => {
    if (saved() === null && document.visibilityState === 'visible') void read();
  };
  onMount(() => {
    window.addEventListener('online', readAgain);
    document.addEventListener('visibilitychange', readAgain);
  });
  onCleanup(() => {
    window.removeEventListener('online', readAgain);
    document.removeEventListener('visibilitychange', readAgain);
  });

  /** Resolves true when the file reached the user (or the app took it). */
  const save = async (): Promise<boolean> => {
    const source = saved();
    if (!notesToSave(source) || saving()) return false;
    setSaving(true);
    setSaveError('');
    try {
      const result = await exportBackup(source, {
        passphrase: passphrase(),
        includeFiles: withFiles(),
        onProgress: setSaveProgress,
      });
      if (!result.ok) setSaveError(result.error);
      return result.ok;
    } finally {
      setSaveProgress('');
      setSaving(false);
    }
  };

  const about = () => {
    const path = aboutPagePath(authStore.minor()?.age_group ?? '');
    return path ? `${getAccountUrl()}${path}` : null;
  };

  const show = (which: 'ask' | 'code') => {
    setOpen(open() === which ? null : which);
    setLine(null);
  };

  const send = async (e: Event) => {
    e.preventDefault();
    if (busy() || !email().trim()) return;
    setBusy(true);
    setLine(null);
    const result = await askAParent(email());
    setBusy(false);
    setLine(result.ok ? FAMILY_COPY.sent : result.message);
  };

  const redeem = async (e: Event) => {
    e.preventDefault();
    if (busy() || !codeComplete(code())) return;
    setBusy(true);
    setLine(null);
    const result = await redeemCode(code());
    setBusy(false);
    if (result.ok) {
      // Approved: the notes replace this screen.
      authStore.setMinor(result.value);
      return;
    }
    setLine(result.message);
  };

  return (
    <div class="awaiting-parent">
      <div class="awaiting-parent-card">
        <h1>{FAMILY_COPY.awaitingTitle}</h1>
        <div class="awaiting-parent-actions">
          <button class="btn" aria-expanded={open() === 'ask'} onClick={() => show('ask')}>
            {FAMILY_COPY.askParent}
          </button>
          <button class="btn btn-secondary" aria-expanded={open() === 'code'} onClick={() => show('code')}>
            {FAMILY_COPY.haveCode}
          </button>
          <Show when={notesToSave(saved())}>
            <button class="btn btn-secondary" onClick={() => { setSaveError(''); setSaveOpen(true); }}>
              {FAMILY_COPY.saveNotes}
            </button>
          </Show>
        </div>

        <Show when={open() === 'ask'}>
          <form class="form-group awaiting-parent-form" onSubmit={send}>
            <label for="awaiting-parent-email">{FAMILY_COPY.email}</label>
            <input
              id="awaiting-parent-email"
              type="email"
              autocomplete="email"
              value={email()}
              onInput={(e) => setEmail(e.currentTarget.value)}
            />
            <button class="btn" type="submit" disabled={busy() || !email().trim()}>
              {FAMILY_COPY.send}
            </button>
          </form>
        </Show>

        <Show when={open() === 'code'}>
          <form class="form-group awaiting-parent-form" onSubmit={redeem}>
            <label for="awaiting-parent-code">{FAMILY_COPY.code}</label>
            <input
              id="awaiting-parent-code"
              type="text"
              inputmode="text"
              autocomplete="one-time-code"
              autocapitalize="characters"
              spellcheck={false}
              maxlength={11}
              value={code()}
              onInput={(e) => setCode(formatCode(e.currentTarget.value))}
            />
            <button class="btn" type="submit" disabled={busy() || !codeComplete(code())}>
              {FAMILY_COPY.useCode}
            </button>
          </form>
        </Show>

        <p class="awaiting-parent-line" role="status" aria-live="polite">{line() ?? ''}</p>

        <div class="awaiting-parent-links">
          <Show when={about()}>
            {(href) => (
              <a href={href()} target="_blank" rel="noopener noreferrer">{FAMILY_COPY.aboutLocation}</a>
            )}
          </Show>
          <button class="btn btn-secondary btn-sm" onClick={() => { if (!signOutInShell()) void authStore.logout(); }}>
            {FAMILY_COPY.signOut}
          </button>
        </div>
      </div>

      <Show when={saveOpen() && notesToSave(saved())}>
        <ExportDialog
          exporting={saving()}
          passphrase={passphrase()}
          onPassphrase={setPassphrase}
          error={saveError()}
          hasFiles={notesWithFiles(saved())}
          includeFiles={withFiles()}
          onIncludeFiles={setWithFiles}
          progress={saveProgress()}
          onCancel={() => { setSaveError(''); setSaveOpen(false); }}
          onExport={async () => {
            // Closed only when the file reached the user: a failure has a
            // message to show.
            if (await save()) setSaveOpen(false);
          }}
        />
      </Show>
    </div>
  );
};

export default AwaitingParent;
