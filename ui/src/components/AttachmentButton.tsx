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

import { Component, createEffect, createSignal, on, For, Show } from 'solid-js';
import { ACCEPT_ATTR } from '../lib/attachmentUpload';
import {
  keepOffered,
  unconfirmedAttachmentTitle,
  unconfirmedAttachmentBody,
  keepAttachmentLabel,
  deleteUnconfirmedLabel,
} from '../lib/attachmentTrust';
import type { AttachmentStore, ShownAttachment } from '../lib/attachmentStore';
import { inStrip, notHereText } from '../lib/attachmentMedia';
import { PDF_THUMB_MAX_BYTES, isPdf } from '../lib/pdfLayout';
import { canRecord, clockText, createVoiceRecorder, isAudio } from '../lib/voiceRecording';
import { canScan, scanDocument, scanFailedText } from '../lib/shellScan';
import { authStore } from '../stores/auth';
import { googleScannerBarred } from '../lib/family';
import { isAndroidShell } from '../lib/offlineShell';
import { AudioPlayer } from './AudioPlayer';
import UpgradePrompt from './UpgradePrompt';
import { imagesHiddenText, showImagesText } from '../lib/receivedImages';
import { localeTag, t } from '../lib/i18n';

/**
 * The Attachments dialog: add files, and every attachment of the note with its
 * preview, Download and Delete, flagged files with Keep. The state is the
 * note window's attachment store (lib/attachmentStore.ts), shared with the
 * image strip and the viewer.
 */
interface Props {
  store: AttachmentStore;
  /** Open an image or video in the full-screen viewer. */
  onOpen?: (att: ShownAttachment) => void;
  /** Open a PDF in the PDF viewer. */
  onOpenPdf?: (att: ShownAttachment) => void;
  /** Put an image in the note's text (lib/inlineImages); absent for a checklist. */
  onPutInText?: (att: ShownAttachment) => void;
  /** The attachments the text already shows, by lowercased id. */
  inText?: ReadonlySet<string>;
  /** The note's pictures are not accepted yet (lib/receivedImages): a line and Show images above the files. */
  imagesHeld?: boolean;
  onShowImages?: () => void;
}

/** A file with no preview of its own. */
const FileIcon: Component = () => (
  <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
    <path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><polyline points="13 2 13 9 20 9"/>
  </svg>
);

/** The upload bar: filled by the share sent, or moving while a file is sealed. */
export const UploadBar: Component<{ store: AttachmentStore }> = (props) => (
  <Show when={props.store.uploading()}>
    <div
      class={props.store.progress() === null ? 'upload-progress upload-progress-busy' : 'upload-progress'}
      role="progressbar"
      aria-label={t('attachments.uploading')}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={props.store.progress() === null ? undefined : Math.round(props.store.progress()! * 100)}
    >
      <div class="upload-bar" style={{ width: `${Math.round((props.store.progress() ?? 0) * 100)}%` }} />
    </div>
  </Show>
);

/** An upload's error line and the out-of-storage prompt. */
export const UploadNotices: Component<{ store: AttachmentStore }> = (props) => (
  <>
    <Show when={props.store.error()}>
      <div class="attachment-error" role="alert">{props.store.error()}</div>
    </Show>
    <Show when={props.store.storageLimit()}>
      <UpgradePrompt message={t('attachments.storageFull')} />
    </Show>
  </>
);

/** Ask for files and add them to the note. */
export function pickFiles(store: AttachmentStore) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = ACCEPT_ATTR;
  input.multiple = true;
  input.onchange = () => {
    const files = input.files;
    if (files && files.length) void store.upload(Array.from(files));
  };
  input.click();
}

const AttachmentButton: Component<Props> = (props) => {
  const store = props.store;
  // Voice recordings (lib/voiceRecording): offered only where this browser or
  // app can record. Closing the dialog mid-recording saves what was recorded.
  const recordable = canRecord();
  const rec = createVoiceRecorder(async (file) => (await store.upload([file])).length > 0);
  const recording = () => rec.state() === 'starting' || rec.state() === 'recording';
  // A document scan (lib/shellScan): in an app that has a scanner. Not
  // Google's, in the Android app, for a Child Account under 16 (lib/family).
  const scannable = canScan() && !(isAndroidShell() && googleScannerBarred(authStore.minor()));
  const [scanning, setScanning] = createSignal(false);
  const scan = async () => {
    setScanning(true);
    store.setError('');
    const outcome = await scanDocument();
    setScanning(false);
    if (outcome === 'cancelled') return;
    if (outcome === 'failed') { store.setError(scanFailedText()); return; }
    await store.upload(outcome.files);
  };
  // Previews this browser could not draw (a HEIC kept as HEIC, outside
  // Safari): they show as a file instead of a broken image.
  const [unshowable, setUnshowable] = createSignal<Record<string, true>>({});
  const canShow = (att: ShownAttachment) => !unshowable()[att.card];

  // While the dialog is open, every image and video previews here, flagged
  // ones included: a flagged file must be seen before it can be kept. A PDF up
  // to PDF_THUMB_MAX_BYTES loads too, and shows its first page.
  createEffect(on(store.items, (list) => {
    for (const att of list) {
      if (!att.blobUrl && !store.unavailable()[att.card]
        && (att.contentType.startsWith('image/') || att.contentType.startsWith('video/')
          || (isPdf(att.contentType) && att.size <= PDF_THUMB_MAX_BYTES))) {
        void store.load(att);
      }
      if (isPdf(att.contentType) && att.blobUrl) store.pdfThumb(att);
    }
  }));

  // The figure in the language's own way (1.5, 1,5), to one decimal.
  const formatSize = (bytes: number) => {
    if (bytes < 1024) return t('attachments.sizeBytes', { size: bytes });
    const tenth = new Intl.NumberFormat(localeTag(), { minimumFractionDigits: 1, maximumFractionDigits: 1, useGrouping: false });
    if (bytes < 1048576) return t('attachments.sizeKb', { size: tenth.format(bytes / 1024) });
    return t('attachments.sizeMb', { size: tenth.format(bytes / 1048576) });
  };

  const opensInViewer = (att: ShownAttachment) => !!props.onOpen && inStrip({
    contentType: att.contentType, size: att.size, blobUrl: att.blobUrl,
    openedOk: !!att.opened, unconfirmed: att.unconfirmed,
  });

  return (
    <div class="attachment-section">
      {/* Nothing to add to a note this reader may only read (lib/noteAccess). */}
      <Show when={!store.readOnly()}>
      <div class="attachment-header">
        <Show
          when={recording()}
          fallback={
            <>
              <button class="fmt-btn attachment-add-btn" onClick={() => pickFiles(store)} disabled={store.uploading()} title={t('attachments.add')}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/>
                </svg>
                <span class="attachment-plus">+</span>
              </button>
              <Show when={recordable}>
                <button
                  class="fmt-btn attachment-record-btn"
                  onClick={() => void rec.start()}
                  disabled={store.uploading() || rec.state() === 'saving'}
                  title={t('voice.record')}
                  aria-label={t('voice.record')}
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
                    <rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10v1a7 7 0 0 0 14 0v-1"/><line x1="12" y1="18" x2="12" y2="22"/>
                  </svg>
                </button>
              </Show>
              <Show when={scannable}>
                <button
                  class="fmt-btn attachment-scan-btn"
                  onClick={() => void scan()}
                  disabled={store.uploading() || scanning() || rec.state() === 'saving'}
                  title={t('scan.scanDocument')}
                  aria-label={t('scan.scanDocument')}
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><line x1="7" y1="12" x2="17" y2="12"/>
                  </svg>
                </button>
              </Show>
            </>
          }
        >
          <div class="record-bar" role="status">
            <span class={rec.state() === 'recording' ? 'record-dot record-dot-on' : 'record-dot'} aria-hidden="true" />
            <span class="record-time">{clockText(rec.seconds())}</span>
            <button class="btn btn-sm" onClick={rec.stop} disabled={rec.state() !== 'recording'}>{t('voice.stop')}</button>
            <button class="btn btn-sm btn-secondary" onClick={rec.cancel}>{t('common.cancel')}</button>
          </div>
        </Show>
        <UploadBar store={store} />
      </div>
      </Show>

      <UploadNotices store={store} />
      <Show when={rec.error()}>
        <div class="attachment-error" role="alert">{rec.error()}</div>
      </Show>
      <Show when={rec.unsaved()}>
        <div class="record-unsaved">
          <span>{t('voice.unsaved')}</span>
          <button class="btn btn-sm" onClick={() => void rec.retry()} disabled={rec.state() !== 'idle'}>{t('voice.tryAgain')}</button>
          <button class="btn btn-sm btn-secondary" onClick={rec.discard}>{t('common.delete')}</button>
        </div>
      </Show>

      <Show when={props.imagesHeld}>
        <div class="attachment-hidden" role="note">
          <span>{imagesHiddenText()}</span>
          <button type="button" class="btn btn-sm btn-secondary" onClick={() => props.onShowImages?.()}>{showImagesText()}</button>
        </div>
      </Show>
      <Show when={store.items().length > 0}>
        <div class="attachment-gallery">
          <For each={store.items()}>
            {(att) => (
              <div class="attachment-card">
                {/* Inline preview for images */}
                <Show when={att.contentType.startsWith('image/') && att.blobUrl && canShow(att)}>
                  <img
                    class="attachment-preview-img" src={att.blobUrl} alt={att.filename} loading="lazy"
                    onLoad={() => store.markSeen(att.card)}
                    onError={() => setUnshowable(prev => ({ ...prev, [att.card]: true }))}
                    onClick={() => { if (opensInViewer(att)) props.onOpen!(att); }}
                  />
                </Show>

                {/* Inline preview for videos */}
                <Show when={att.contentType.startsWith('video/') && att.blobUrl}>
                  <video
                    class="attachment-preview-video" src={att.blobUrl} controls preload="metadata"
                    onPlay={() => store.markSeen(att.card)}
                  />
                </Show>

                {/* A PDF: its first page once drawn, opening the PDF viewer. */}
                <Show when={isPdf(att.contentType)}>
                  <button
                    class="attachment-pdf"
                    onClick={() => props.onOpenPdf?.(att)}
                    disabled={!props.onOpenPdf}
                    aria-label={t('attachments.openFile', { name: att.filename })}
                  >
                    <Show when={store.pdfThumbs()[att.card]} fallback={<span class="attachment-file-icon"><FileIcon /></span>}>
                      {(src) => <img class="attachment-preview-img attachment-pdf-thumb" src={src()} alt="" />}
                    </Show>
                    <span class="attachment-pdf-badge">PDF</span>
                  </button>
                </Show>

                {/* A recording or audio file: Play, then the player. */}
                <Show when={isAudio(att.contentType)}>
                  <AudioPlayer store={store} att={att} />
                </Show>

                {/* Non-previewable files */}
                <Show when={!isPdf(att.contentType) && !isAudio(att.contentType)
                  && ((!att.contentType.startsWith('image/') && !att.contentType.startsWith('video/')) || !canShow(att)
                    || props.imagesHeld)}>
                  <div class="attachment-file-icon">
                    <FileIcon />
                  </div>
                </Show>

                {/* Loading state */}
                <Show when={(att.contentType.startsWith('image/') || att.contentType.startsWith('video/')) && !att.blobUrl
                  && !props.imagesHeld}>
                  <div class="attachment-loading">
                    {store.unavailable()[att.card] ? notHereText(navigator.onLine) : t('common.loading')}
                  </div>
                </Show>

                <div class="attachment-card-footer">
                  <span class="attachment-name" title={att.filename}>{att.filename}</span>
                  <span class="attachment-size">{formatSize(att.size)}</span>
                  <div class="attachment-card-actions">
                    <Show when={props.onPutInText && att.contentType.startsWith('image/') && !!att.opened && !att.unconfirmed
                      && canShow(att) && !props.inText?.has(att.id.toLowerCase())}>
                      <button class="attachment-action" onClick={() => props.onPutInText?.(att)} title={t('attachments.putInText')} aria-label={t('attachments.putInText')}>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
                          <line x1="4" y1="5" x2="20" y2="5"/><rect x="4" y="9" width="10" height="7" rx="1"/><line x1="4" y1="20" x2="20" y2="20"/>
                        </svg>
                      </button>
                    </Show>
                    <button class="attachment-action" onClick={() => void store.download(att)} title={t('common.download')}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                    </button>
                    <Show when={!store.readOnly()}>
                      <button class="attachment-action attachment-action-danger" onClick={() => void store.remove(att.id)} title={t('common.delete')}>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                      </button>
                    </Show>
                  </div>
                </div>

                {/* Opened only under a key from before someone lost access:
                    shown, never brought forward unless the person keeps it
                    after seeing it (attachmentTrust.ts). */}
                <Show when={att.unconfirmed}>
                  <div class="notice-warning attachment-unconfirmed">
                    <div class="attachment-unconfirmed-title">{unconfirmedAttachmentTitle()}</div>
                    <div>{unconfirmedAttachmentBody()}</div>
                    <Show when={!store.readOnly()}>
                    <div class="attachment-unconfirmed-actions">
                      <Show when={keepOffered({ unconfirmed: att.unconfirmed, held: !!att.blobUrl, seen: !!store.seen()[att.card] })}>
                        <button class="btn" disabled={store.keeping() === att.card} onClick={() => void store.keep(att)}>
                          {keepAttachmentLabel()}
                        </button>
                      </Show>
                      <button class="btn btn-secondary" onClick={() => void store.remove(att.id)}>
                        {deleteUnconfirmedLabel()}
                      </button>
                    </div>
                    </Show>
                  </div>
                </Show>
              </div>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
};

export default AttachmentButton;
