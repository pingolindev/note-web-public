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

import { Component, For, Show } from 'solid-js';
import type { AttachmentStore, ShownAttachment } from '../lib/attachmentStore';
import { inStrip, isVideo } from '../lib/attachmentMedia';
import { UploadBar, UploadNotices } from './AttachmentButton';
import { imagesHiddenText, showImagesText } from '../lib/receivedImages';
import { t } from '../lib/i18n';

/** The note's images and videos, in the order they were added. */
export const stripMedia = (items: ShownAttachment[]) => items.filter(att => inStrip({
  contentType: att.contentType, size: att.size, blobUrl: att.blobUrl,
  openedOk: !!att.opened, unconfirmed: att.unconfirmed,
}));

/**
 * A note's images and videos, above its text; tap one to
 * open it full size. Uploads show their progress and errors
 * here too, so a file added by pasting is seen arriving, or
 * failing. Other files stay in the Attachments dialog.
 */
const AttachmentStrip: Component<{
  store: AttachmentStore;
  media: ShownAttachment[];
  onOpen: (index: number) => void;
  /** The note's pictures are not accepted yet (lib/receivedImages): a line and Show images, no tiles. */
  held?: boolean;
  onShowImages?: () => void;
}> = (props) => {
  const shown = () => props.held || props.media.length > 0 || props.store.uploading()
    || !!props.store.error() || props.store.storageLimit();

  return (
    <Show when={shown()}>
      <div class="attachment-strip">
        <Show when={props.held}>
          <div class="attachment-hidden" role="note">
            <span>{imagesHiddenText()}</span>
            <button type="button" class="btn btn-sm btn-secondary" onClick={() => props.onShowImages?.()}>{showImagesText()}</button>
          </div>
        </Show>
        <Show when={!props.held && props.media.length > 0}>
          <div class="attachment-strip-row">
            <For each={props.media}>
              {(att, i) => (
                <button
                  type="button"
                  class="attachment-strip-tile"
                  onClick={() => props.onOpen(i())}
                  aria-label={t('attachments.openFile', { name: att.filename })}
                >
                  <Show
                    when={att.blobUrl}
                    fallback={
                      <span class="attachment-strip-placeholder" aria-hidden="true">
                        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">
                          <rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/>
                        </svg>
                      </span>
                    }
                  >
                    <Show
                      when={isVideo(att.contentType)}
                      fallback={<img src={att.blobUrl} alt="" draggable={false} />}
                    >
                      <video src={att.blobUrl} muted playsinline preload="metadata" tabIndex={-1} />
                    </Show>
                  </Show>
                  <Show when={isVideo(att.contentType)}>
                    <span class="attachment-strip-play" aria-hidden="true">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><polygon points="7 4 20 12 7 20 7 4"/></svg>
                    </span>
                  </Show>
                </button>
              )}
            </For>
          </div>
        </Show>
        <UploadBar store={props.store} />
        <UploadNotices store={props.store} />
      </div>
    </Show>
  );
};

export default AttachmentStrip;
