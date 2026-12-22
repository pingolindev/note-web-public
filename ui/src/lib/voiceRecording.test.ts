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
import { describe, expect, it } from 'vitest';
import { bareType, clockText, isAudio, micErrorText, pickRecordingType, recordingName } from './voiceRecording';
import { translate } from './i18n/translate';

describe('voiceRecording', () => {
  it('records AAC where it can, then plain MP4, then WebM Opus', () => {
    const only = (...ok: string[]) => (t: string) => ok.includes(t);
    expect(pickRecordingType(only('audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm;codecs=opus'))).toBe('audio/mp4;codecs=mp4a.40.2');
    // Safari answering only the plain type: still its AAC, never WebM first.
    expect(pickRecordingType(only('audio/mp4', 'audio/webm;codecs=opus'))).toBe('audio/mp4');
    // Firefox.
    expect(pickRecordingType(only('audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'))).toBe('audio/webm;codecs=opus');
    expect(pickRecordingType(only())).toBeNull();
  });

  it('stores the type without its codecs', () => {
    expect(bareType('audio/webm;codecs=opus')).toBe('audio/webm');
    expect(bareType('Audio/MP4')).toBe('audio/mp4');
  });

  it('names a recording by its start, with the extension of its type', () => {
    const at = new Date(2026, 10, 27, 9, 5);
    expect(recordingName(at, 'audio/mp4;codecs=mp4a.40.2')).toBe('Recording 2026-11-27 09.05.m4a');
    expect(recordingName(at, 'audio/webm;codecs=opus')).toBe('Recording 2026-11-27 09.05.webm');
    // The word is the locale files' (written into the note in the language shown); the date and time are the same in every language.
    expect(recordingName(at, 'audio/mp4')).toBe(`${translate('en', 'voice.recordingName', { date: '2026-11-27', time: '09.05' })}.m4a`);
    expect(recordingName(at, 'audio/ogg')).toBe('Recording 2026-11-27 09.05.ogg');
  });

  it('shows the time as a clock', () => {
    expect(clockText(0)).toBe('0:00');
    expect(clockText(7.9)).toBe('0:07');
    expect(clockText(754)).toBe('12:34');
    expect(clockText(3723)).toBe('1:02:03');
    expect(clockText(-3)).toBe('0:00');
  });

  it('says why the microphone could not be had', () => {
    expect(micErrorText('NotAllowedError')).toBe('Microphone access is off.');
    expect(micErrorText('NotFoundError')).toBe('No microphone found.');
    expect(micErrorText('AbortError')).toBe("Couldn't start recording.");
    expect(micErrorText(undefined)).toBe("Couldn't start recording.");
  });

  it('knows audio by its type', () => {
    expect(isAudio('audio/mp4')).toBe(true);
    expect(isAudio('video/mp4')).toBe(false);
  });
});
