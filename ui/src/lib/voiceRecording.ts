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
 * Voice recordings, added to a note
 * as audio attachments.
 *
 * The microphone is asked for only when Record is pressed, and let go the
 * moment the recording stops. The recording lives in memory until it is saved
 * as an attachment (sealed and uploaded like any file); one that does not save
 * is kept for another try rather than lost.
 *
 * Format. AAC in MP4 plays everywhere (every browser, both apps), so it goes
 * first; Safari and the iOS app record it, as does Chrome where the system has
 * an AAC encoder. Elsewhere (Firefox, Chrome on Linux) Opus: WebM, or MP4.
 */
import { createSignal, onCleanup } from 'solid-js';
import { withWebmDuration } from './webmDuration';
import { t } from './i18n';

/** Tried in this order. Plain MP4 is AAC in Safari, and Opus where there is
 *  no AAC encoder (Chrome on Linux); Firefox records no MP4 at all. */
export const RECORDING_TYPES = [
  'audio/mp4;codecs=mp4a.40.2',
  'audio/mp4',
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/ogg;codecs=opus',
] as const;
/** A recording stops, and is saved, at this length. */
export const RECORDING_MAX_SECONDS = 30 * 60;
/** Speech, not music: about 0.5 MB a minute. */
export const RECORDING_BITS_PER_SECOND = 64_000;

export function isAudio(contentType: string): boolean {
  return contentType.startsWith('audio/');
}

export function pickRecordingType(supported: (type: string) => boolean): string | null {
  for (const type of RECORDING_TYPES) if (supported(type)) return type;
  return null;
}

/** `audio/webm;codecs=opus` → `audio/webm`: what the file is stored as. */
export function bareType(mime: string): string {
  return mime.split(';')[0].trim().toLowerCase();
}

function extensionFor(mime: string): string {
  const type = bareType(mime);
  return type === 'audio/mp4' ? 'm4a' : type === 'audio/ogg' ? 'ogg' : 'webm';
}

/**
 * "Recording 2026-11-27 14.05.m4a": the name the file is kept under in the
 * note, so the word is in the language shown, the date and time the same in
 * every language.
 */
export function recordingName(at: Date, mime: string): string {
  const p = (n: number) => String(n).padStart(2, '0');
  const date = `${at.getFullYear()}-${p(at.getMonth() + 1)}-${p(at.getDate())}`;
  const time = `${p(at.getHours())}.${p(at.getMinutes())}`;
  return `${t('voice.recordingName', { date, time })}.${extensionFor(mime)}`;
}

/** 0:07, 12:34, 1:02:03 */
export function clockText(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

/** Why the microphone could not be had, in one line. */
export function micErrorText(name: string | undefined): string {
  if (name === 'NotAllowedError' || name === 'SecurityError') return t('voice.micOff');
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return t('voice.noMic');
  return t('voice.startFailed');
}

/** Whether this browser or app can record: Record is offered only where it can. */
export function canRecord(): boolean {
  return typeof window !== 'undefined'
    && typeof MediaRecorder !== 'undefined'
    && typeof navigator.mediaDevices?.getUserMedia === 'function'
    && pickRecordingType(type => MediaRecorder.isTypeSupported(type)) !== null;
}

export type RecorderState = 'idle' | 'starting' | 'recording' | 'saving';

/** A WebM recording with its length written in (lib/webmDuration); others as they are. */
async function withLength(blob: Blob, lengthMs: number): Promise<Blob> {
  if (blob.type !== 'audio/webm') return blob;
  try {
    const fixed = withWebmDuration(new Uint8Array(await blob.arrayBuffer()), lengthMs);
    return fixed ? new Blob([fixed as BlobPart], { type: blob.type }) : blob;
  } catch {
    return blob;
  }
}

/**
 * A recorder for one component. `save` adds the finished file to the note and
 * says whether it did. Unmounted while recording (the dialog closed), it stops
 * and saves what it has.
 */
export function createVoiceRecorder(save: (file: File) => Promise<boolean>) {
  const [state, setState] = createSignal<RecorderState>('idle');
  const [seconds, setSeconds] = createSignal(0);
  const [error, setError] = createSignal('');
  /** A recording that did not save: kept for Try again. */
  const [unsaved, setUnsaved] = createSignal<File | null>(null);
  let recorder: MediaRecorder | null = null;
  let stream: MediaStream | null = null;
  let timer = 0;
  let startedAt = 0;
  /** Stop saves; Cancel does not. */
  let keep = false;

  const release = () => {
    clearInterval(timer);
    timer = 0;
    stream?.getTracks().forEach(track => track.stop());
    stream = null;
    recorder = null;
  };

  const store = async (file: File) => {
    setState('saving');
    const ok = await save(file).catch(() => false);
    setUnsaved(ok ? null : file);
    setState('idle');
  };

  const start = async () => {
    if (state() !== 'idle') return;
    setError('');
    setState('starting');
    const type = pickRecordingType(candidate => MediaRecorder.isTypeSupported(candidate));
    let got: MediaStream;
    try {
      got = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (e) {
      setState('idle');
      setError(micErrorText((e as { name?: string } | null)?.name));
      return;
    }
    // Cancelled while the microphone was being asked for.
    if (state() !== 'starting') { got.getTracks().forEach(track => track.stop()); return; }
    stream = got;
    const chunks: Blob[] = [];
    let rec: MediaRecorder;
    try {
      rec = new MediaRecorder(got, { mimeType: type ?? undefined, audioBitsPerSecond: RECORDING_BITS_PER_SECOND });
    } catch {
      release();
      setState('idle');
      setError(t('voice.startFailed'));
      return;
    }
    recorder = rec;
    keep = false;
    rec.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
    rec.onstop = () => {
      const mime = rec.mimeType || type || 'audio/webm';
      const at = new Date(startedAt);
      const lengthMs = Date.now() - startedAt;
      release();
      const blob = new Blob(chunks, { type: bareType(mime) });
      if (!keep || blob.size === 0) { setState('idle'); return; }
      setState('saving');
      void withLength(blob, lengthMs).then(file =>
        store(new File([file], recordingName(at, mime), { type: bareType(mime) })));
    };
    rec.start();
    startedAt = Date.now();
    setSeconds(0);
    setState('recording');
    timer = window.setInterval(() => {
      const s = (Date.now() - startedAt) / 1000;
      setSeconds(s);
      if (s >= RECORDING_MAX_SECONDS) stop();
    }, 250);
  };

  const stop = () => {
    if (state() !== 'recording' || !recorder) return;
    keep = true;
    recorder.stop();
  };

  const cancel = () => {
    if (state() === 'starting') { setState('idle'); return; }
    if (state() !== 'recording' || !recorder) return;
    keep = false;
    recorder.stop();
  };

  const retry = async () => {
    const file = unsaved();
    if (file && state() === 'idle') await store(file);
  };

  onCleanup(() => {
    if (state() === 'recording') stop();
    else if (state() === 'starting') setState('idle');
  });

  return { state, seconds, error, unsaved, start, stop, cancel, retry, discard: () => setUnsaved(null) };
}
