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
 * A document scan, in the phone apps.
 *
 * The app's own scanner does the work (Apple's document camera on iOS,
 * Google's scanner on Android where Google Play services are): it finds the
 * page's edges, takes as many pages as wanted and makes one PDF. The app keeps
 * that PDF the way it keeps a shared file and answers with its batch, which
 * the page reads like a share (lib/shellShared) and adds to the note.
 *
 * Offered only where the app says it can scan (`window.__pingolinScan`): not
 * in a browser, not in the Android build without Google Play services, not on
 * an iPhone without a camera.
 */
import { askShell, shellHook } from './shellChannel';
import { doneWithShared, isSharedBatch, readShared, shellSharesIn } from './shellShared';
import { t } from './i18n';

type ScanWindow = Window & { __pingolinScan?: unknown };

/** How long the page waits for a scan: a long document, page by page. */
export const SCAN_WAIT_MS = 30 * 60 * 1000;

/** What the note says when a scan did not come back. */
export const scanFailedText = (): string => t('scan.failed');

export function canScan(): boolean {
  return typeof window !== 'undefined' && (window as ScanWindow).__pingolinScan === 1 && shellSharesIn();
}

export type ScanOutcome = { files: File[] } | 'cancelled' | 'failed';

/** Ask the app to scan; the PDF it made, or what happened instead. */
export async function scanDocument(): Promise<ScanOutcome> {
  const hook = shellHook();
  if (!hook || !canScan()) return 'failed';
  const answer = await askShell(hook, { op: 'scan', id: crypto.randomUUID() }, SCAN_WAIT_MS);
  if (!answer) return 'failed';
  if (answer.ok !== true) return answer.cancelled === true ? 'cancelled' : 'failed';
  const batch = answer.shared;
  if (!isSharedBatch(batch)) return 'failed';
  const shared = await readShared(batch);
  if (!shared) return 'failed';
  doneWithShared(batch);
  return shared.files.length > 0 ? { files: shared.files } : 'failed';
}
