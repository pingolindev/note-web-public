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

import { Component, For, Show, createEffect, createMemo, on } from 'solid-js';
import type { AttachmentStore, ShownAttachment } from '../lib/attachmentStore';
import { notHereText } from '../lib/attachmentMedia';
import { isAudio } from '../lib/voiceRecording';
import { t } from '../lib/i18n';

/** Cards whose Play was pressed before the file was here: played when it arrives. */
const playWhenHeld = new Set<string>();

/**
 * One audio attachment (a voice recording, or an audio file). Play decrypts it
 * the first time, then the browser's own player takes over: play, pause,
 * position, length. Audio is not loaded with the note: a recording can be
 * long, and opening a note should not spend data on it.
 */
export const AudioPlayer: Component<{ store: AttachmentStore; att: ShownAttachment; showName?: boolean }> = (props) => {
  let audio: HTMLAudioElement | undefined;
  createEffect(on(() => props.att.blobUrl, (url) => {
    if (!url || !audio || !playWhenHeld.has(props.att.card)) return;
    playWhenHeld.delete(props.att.card);
    void audio.play().catch(() => { /* the player's own Play is there */ });
  }));
  const state = () => props.store.unavailable()[props.att.card]
    ? notHereText(navigator.onLine)
    : props.store.isLoading(props.att.card) ? t('common.loading') : '';

  return (
    <div class="audio-player">
      <Show
        when={props.att.blobUrl}
        fallback={
          <button
            class="audio-play"
            onClick={() => { playWhenHeld.add(props.att.card); void props.store.load(props.att); }}
            aria-label={t('audio.play', { name: props.att.filename })}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4" /></svg>
            <span class="audio-name">{props.att.filename}</span>
            <Show when={state()}>
              <span class="audio-state">{state()}</span>
            </Show>
          </button>
        }
      >
        {(url) => (
          <>
            <Show when={props.showName}>
              <span class="audio-name" title={props.att.filename}>{props.att.filename}</span>
            </Show>
            <audio
              ref={audio}
              controls
              preload="metadata"
              src={url()}
              aria-label={props.att.filename}
              onPlay={() => props.store.markSeen(props.att.card)}
            />
          </>
        )}
      </Show>
    </div>
  );
};

/**
 * The note's recordings and audio files, under its photos (AttachmentStrip).
 * Flagged ones stay in the Attachments dialog, as flagged photos do.
 */
const AudioStrip: Component<{ store: AttachmentStore }> = (props) => {
  const audios = createMemo(() => props.store.items()
    .filter(a => isAudio(a.contentType) && !!a.opened && !a.unconfirmed));
  return (
    <Show when={audios().length > 0}>
      <div class="audio-strip">
        <For each={audios()}>
          {(att) => <AudioPlayer store={props.store} att={att} showName />}
        </For>
      </div>
    </Show>
  );
};

export default AudioStrip;
