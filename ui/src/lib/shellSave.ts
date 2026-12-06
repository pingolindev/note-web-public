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
 * Hand a file to the app shell (Android, iOS) for saving.
 *
 * A WebView cannot download a `blob:` URL: `<a download>` does nothing
 * (there is no download UI) and DownloadManager cannot fetch blob: schemes,
 * so attachment "Download" and the backup export would silently do nothing
 * in the app. The shell gives the page a `window.pingolinSave` object (on
 * Android an origin-scoped WebMessageListener, on iOS a script message
 * handler behind the same surface), and writes what the page posts into the
 * device's Downloads (Android) or offers it in the share sheet (iOS).
 *
 * Two ways across, picked by what the shell says it takes:
 *
 * - In parts, when the shell sets `window.__pingolinSaveParts = 1` (Note
 *   Android and iOS). `begin`, then `part` after `part` of
 *   [SHELL_SAVE_PART_BYTES], then `end`, each answered on the object's
 *   `onmessage` before the next goes. One part is on the bridge at a time, so a
 *   100 MB video never sits in memory as one 133 MB string, and the answer to
 *   `end` says the file was written.
 * - One message, `{filename, mimeType, dataBase64}`, for a shell without
 *   parts (an iOS app from before them: the page comes from the server, the
 *   shell from the store). The message crosses as one string, so it stops at
 *   [SHELL_SAVE_MAX_BYTES]; past that the copy itself is a jank and OOM
 *   hazard. Nothing answers it: "handed" there is not "saved".
 *
 * In a browser the object is absent, [shellSaveAvailable] is false, and
 * callers keep the anchor download that works everywhere else.
 */

import { toB64Fast } from './fastBase64';
import { askShell, shellHook, tellShell, type ShellAnswer, type ShellHook } from './shellChannel';

type ShellSaveWindow = Window & { __pingolinSaveParts?: unknown };

/** The most one message may carry (a shell without parts). */
export const SHELL_SAVE_MAX_BYTES = 18 * 1024 * 1024;
/** One part's bytes: about 2.7 MB of base64 on the bridge. */
export const SHELL_SAVE_PART_BYTES = 2 * 1024 * 1024;
/** The most a save in parts may carry; attachments stop at 100 MB. */
export const SHELL_SAVE_PARTS_MAX_BYTES = 512 * 1024 * 1024;
/** How long the shell has to answer `begin` or a part. */
export const SHELL_SAVE_ANSWER_MS = 30_000;
/** How long it has to answer `end`: it writes the whole file then. */
export const SHELL_SAVE_END_MS = 120_000;

export function shellSaveAvailable(): boolean {
  return shellHook() !== null;
}

/** Whether the shell takes a file in parts (and answers each). */
export function shellSaveTakesParts(): boolean {
  return shellSaveAvailable() && (window as ShellSaveWindow).__pingolinSaveParts === 1;
}

/**
 * - `saved`: in parts, the shell answered that the file is written (Android:
 *   in Downloads; iOS: in the share sheet, which the user may still dismiss).
 * - `handed`: one message, posted; nothing says whether it was written.
 * - `too-large`: over the limit of the way across this shell takes.
 * - `failed`: the shell said no, or did not answer in time.
 * - `unavailable`: no shell (a browser).
 */
export type ShellSaveResult = 'saved' | 'handed' | 'too-large' | 'failed' | 'unavailable';

/** True when the file reached the shell, either way across. */
export const shellSaveOk = (r: ShellSaveResult) => r === 'saved' || r === 'handed';

// One save at a time: the shell keeps one file in parts open, and a second
// `begin` ends the first.
let queue: Promise<unknown> = Promise.resolve();

export function shellSave(
  filename: string,
  mimeType: string,
  data: Blob | string,
): Promise<ShellSaveResult> {
  const run = queue.then(() => saveNow(filename, mimeType || 'application/octet-stream', data));
  queue = run.catch(() => undefined);
  return run;
}

async function saveNow(filename: string, mimeType: string, data: Blob | string): Promise<ShellSaveResult> {
  const hook = shellHook();
  if (!hook) return 'unavailable';
  const blob = typeof data === 'string' ? new Blob([data], { type: mimeType }) : data;
  if (shellSaveTakesParts()) {
    if (blob.size > SHELL_SAVE_PARTS_MAX_BYTES) return 'too-large';
    return sendInParts(hook, filename, mimeType, blob);
  }
  if (blob.size > SHELL_SAVE_MAX_BYTES) return 'too-large';
  hook.postMessage(JSON.stringify({
    filename,
    mimeType,
    dataBase64: toB64Fast(new Uint8Array(await blob.arrayBuffer())),
  }));
  return 'handed';
}

const yes = (answer: ShellAnswer | null) => answer !== null && answer.ok === true;

async function sendInParts(hook: ShellHook, filename: string, mimeType: string, blob: Blob): Promise<ShellSaveResult> {
  const id = crypto.randomUUID();
  const parts = Math.max(1, Math.ceil(blob.size / SHELL_SAVE_PART_BYTES));
  let ended = false;
  try {
    if (!yes(await askShell(hook, { op: 'begin', id, filename, mimeType, size: blob.size, parts }, SHELL_SAVE_ANSWER_MS))) {
      return 'failed';
    }
    for (let index = 0; index < parts; index++) {
      const start = index * SHELL_SAVE_PART_BYTES;
      const bytes = new Uint8Array(await blob.slice(start, Math.min(blob.size, start + SHELL_SAVE_PART_BYTES)).arrayBuffer());
      if (!yes(await askShell(hook, { op: 'part', id, index, dataBase64: toB64Fast(bytes) }, SHELL_SAVE_ANSWER_MS))) {
        return 'failed';
      }
    }
    ended = true;
    return yes(await askShell(hook, { op: 'end', id }, SHELL_SAVE_END_MS)) ? 'saved' : 'failed';
  } finally {
    // A save that stopped half way: the shell drops what it has of it.
    if (!ended) tellShell(hook, { op: 'abort', id });
  }
}
