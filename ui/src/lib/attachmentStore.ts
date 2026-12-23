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
 * One open note's attachments: their opened metadata, the decrypted bytes held
 * for the ones shown, uploads with their progress and errors, download, delete
 * and "Keep file".
 *
 * It was the Attachments dialog's own state (AttachmentButton), so nothing
 * outside the dialog could show a file. The note window now owns one store and
 * hands it to the dialog, the image strip above the text and the full-screen
 * viewer, so an image loaded for the strip is not fetched again when the
 * dialog or the viewer shows it.
 *
 * Create it inside a component (it uses Solid's memo, effect and cleanup).
 */

import { createEffect, createMemo, createSignal, on, onCleanup, untrack, type Accessor } from 'solid-js';
import { apiRequest } from './apiClient';
import { shellSave, shellSaveAvailable, shellSaveOk } from './shellSave';
import { decryptResponse } from './attachmentCrypto';
import { getRetained } from './retainedKeys';
import {
  uploadFile, fetchAttachmentCiphertext, fitsUploadLimit, keepAttachment, type AttachmentRow,
} from './attachmentUpload';
import { openAttachmentMeta, blobKeysFor, type OpenedMeta, keepAttachmentFailed } from './attachmentTrust';
import { autoLoads, notHereText, prepareForUpload, progressFill, reuseRows } from './attachmentMedia';
import { toJpeg } from './heicConvert';
import { FILE_CACHE_MAX_ENTRY_BYTES, forgetFile, keepFile, keptFile } from './fileCache';
import { isVisual } from './receivedImages';
import { confirmAction } from '../components/ConfirmDialog';
import { t } from './i18n';
import { errorLine } from './errorLine';

export interface ShownAttachment {
  id: string;
  /** This version of the row (its id and sealed metadata): the bytes held for
   *  a card, and whether they were seen, belong to the version they were
   *  opened for, never to a later copy of the same id. */
  card: string;
  filename: string;
  contentType: string;
  size: number;
  blobUrl?: string;
  /** How its metadata opened here; null when it opened under no key. */
  opened: OpenedMeta | null;
  /** Opened only under a retired key: shown flagged (attachmentTrust.ts). */
  unconfirmed: boolean;
}

/** A row's version: its id and its sealed metadata (a re-seal changes the latter). */
export const cardOf = (att: AttachmentRow) => `${att.id}:${att.encrypted_meta}`;

export interface AttachmentStoreOptions {
  noteId: string;
  /** The note's attachment rows as last listed. */
  rows: Accessor<AttachmentRow[]>;
  /** The note's content key; null before it resolves (nothing is shown then). */
  contentKey: Accessor<Uint8Array | null>;
  /** List the rows again after a change. */
  refresh: () => Promise<void>;
  /** Make sure the note exists before a file is added to it. */
  ensureNote: () => Promise<boolean>;
  /** An attachment was deleted (its images leave the text). */
  onRemoved?: (id: string) => void;
  /**
   * Whether the note's pictures may show (lib/receivedImages.ts): false for a
   * note someone else shared until the reader accepts its images. Then no
   * image, video or PDF loads, on its own or through `load`, none has a
   * preview, and no PDF page is drawn. `download` still saves the file: that is
   * the reader's own act. Absent: always.
   */
  imagesAllowed?: Accessor<boolean>;
  /**
   * The note is shared with this reader to read only (lib/noteAccess): its
   * files are shown and saved, never added, removed or kept. Absent: never.
   */
  readOnly?: Accessor<boolean>;
}

export type AttachmentStore = ReturnType<typeof createAttachmentStore>;

export function createAttachmentStore(opts: AttachmentStoreOptions) {
  const imagesAllowed = opts.imagesAllowed ?? (() => true);
  const readOnly = opts.readOnly ?? (() => false);
  /** A picture this note may not show yet (`imagesAllowed`). */
  const held = (contentType: string) => isVisual(contentType) && !imagesAllowed();
  const [loadedBlobs, setLoadedBlobs] = createSignal<Record<string, string>>({}); // by card
  // The Blob objects behind the object URLs. The shell save path needs real
  // bytes, and `fetch(blobUrl)` (the textbook way back from URL to Blob) is
  // blocked by the page's own CSP (connect-src has no blob:) and would fail as
  // an unhandled rejection with no visible error. The Blob is already retained
  // in memory by its object URL, so keeping the reference costs nothing.
  const blobObjects: Record<string, Blob> = {}; // by card
  /** PDF cards' first pages (lib/pdfView), by card: object URLs of small JPEGs. */
  const [pdfThumbs, setPdfThumbs] = createSignal<Record<string, string>>({});
  /** Cards whose thumbnail was made or tried: each once. */
  const thumbTried = new Set<string>();
  // How each held Blob's metadata opened with it: what "Keep file" re-seals
  // together with those bytes, and never a later copy.
  const heldMeta: Record<string, OpenedMeta> = {}; // by card
  // Cards whose content this page saw reach the person: an image's `load`, a
  // video's `play`, a download or shell save started from the card. Loading
  // alone is not seeing: previews load on their own.
  const [seen, setSeen] = createSignal<Record<string, true>>({}); // by card
  const markSeen = (card: string) => setSeen(prev => (prev[card] ? prev : { ...prev, [card]: true }));
  const [keeping, setKeeping] = createSignal<string | null>(null);
  // Cards being fetched: the strip, the dialog and the viewer can all ask for
  // the same file at once, and it must download once.
  const [loading, setLoading] = createSignal<Record<string, true>>({});
  /** Files that could not be had: not kept here, and the server out of reach.
   *  Not tried again on their own until the connection is back. */
  const [unavailable, setUnavailable] = createSignal<Record<string, true>>({});
  const [onlineTick, setOnlineTick] = createSignal(0);
  if (typeof window !== 'undefined') {
    const backOnline = () => {
      setUnavailable({});
      setOnlineTick(n => n + 1);
    };
    window.addEventListener('online', backOnline);
    onCleanup(() => window.removeEventListener('online', backOnline));
  }

  const [uploading, setUploading] = createSignal(false);
  /** The upload bar's fill, 0..1; null while a file is sealed (no fraction). */
  const [progress, setProgress] = createSignal<number | null>(0);
  const [error, setError] = createSignal('');
  // Set when the register call is denied for storage quota (402): the upgrade
  // prompt shows instead of a raw one-line error.
  const [storageLimit, setStorageLimit] = createSignal(false);

  /** Let go of what is held for `attId`'s versions: all of them, or all but `keep`. */
  const dropHeld = (attId: string, keep?: string) => {
    const mine = (card: string) => card.startsWith(`${attId}:`) && card !== keep;
    for (const [card, url] of Object.entries(loadedBlobs())) if (mine(card)) URL.revokeObjectURL(url);
    for (const card of Object.keys(blobObjects)) if (mine(card)) delete blobObjects[card];
    for (const card of Object.keys(heldMeta)) if (mine(card)) delete heldMeta[card];
    for (const [card, url] of Object.entries(pdfThumbs())) if (mine(card)) URL.revokeObjectURL(url);
    for (const card of [...thumbTried]) if (mine(card)) thumbTried.delete(card);
    const without = <T,>(prev: Record<string, T>) => Object.keys(prev).some(mine)
      ? Object.fromEntries(Object.entries(prev).filter(([card]) => !mine(card)))
      : prev;
    setSeen(without);
    setLoadedBlobs(without);
    setPdfThumbs(without);
  };

  onCleanup(() => {
    Object.values(loadedBlobs()).forEach(url => URL.revokeObjectURL(url));
    Object.values(pdfThumbs()).forEach(url => URL.revokeObjectURL(url));
  });

  /**
   * The decrypted file held for `card`, for the PDF viewer: read from here,
   * never fetched through its blob: URL (the CSP's connect-src has no blob:;
   * see download).
   */
  const blobOf = (card: string): Blob | undefined => blobObjects[card];

  /** Make a held PDF's card thumbnail, once. A PDF that will not draw keeps its icon. */
  const pdfThumb = (att: ShownAttachment): void => {
    const file = blobObjects[att.card];
    if (!file || thumbTried.has(att.card) || !imagesAllowed()) return;
    thumbTried.add(att.card);
    void import('./pdfView')
      .then(m => m.pdfThumbnail(file))
      .then(jpeg => {
        // Let go meanwhile (a delete, a newer version): nothing to show it on.
        if (!jpeg || blobObjects[att.card] !== file) return;
        const url = URL.createObjectURL(jpeg);
        setPdfThumbs(prev => ({ ...prev, [att.card]: url }));
      })
      .catch(() => { /* the card keeps its icon */ });
  };

  // Memoized: without it each setLoadedBlobs would re-run the per-attachment
  // WASM metadata decrypt for all K attachments, making previews O(K^2) on the
  // main thread. Recomputes only when the rows, the key or the held blobs change.
  /** Last run's rows by card (attachmentMedia.reuseRows). */
  let previousRows: ReadonlyMap<string, ShownAttachment> = new Map();
  const items = createMemo((): ShownAttachment[] => {
    const blobs = loadedBlobs();
    const key = opts.contentKey();
    if (!key) return [];
    // Retired content keys are resolved lazily on the first metadata the current
    // key can't open (a post-rotation blob whose sealed meta is still under the
    // old key, e.g. an interrupted re-key), so the common case pays no
    // localStorage read / unwrap. They open files for the owner's viewing only,
    // and whatever opens only under one is flagged (attachmentTrust.ts).
    let retained: Uint8Array[] | null = null;
    const retired = () => (retained ??= getRetained(opts.noteId));
    const rows = opts.rows().map((att): ShownAttachment => {
      const card = cardOf(att);
      const opened = openAttachmentMeta(att, opts.noteId, key, retired);
      // Metadata that opened under no key: a name to show it by, in the
      // language shown (nothing writes it into the note: Put in text and
      // Keep need opened metadata).
      if (!opened) {
        return {
          id: att.id, card, filename: t('attachments.unopenedFileName', { id: att.id.slice(0, 6) }), contentType: '', size: att.size_bytes,
          blobUrl: blobs[card], opened: null, unconfirmed: false,
        };
      }
      return {
        id: att.id,
        card,
        // Put in text writes the name into the note (its alt text): in the
        // language shown, the word every Note app uses for no title.
        filename: opened.filename || t('common.untitled'),
        contentType: opened.contentType,
        size: att.size_bytes,
        blobUrl: blobs[card],
        opened,
        unconfirmed: opened.unconfirmed,
      };
    });
    // A picture not accepted yet has no preview, whatever is held for it (`imagesAllowed`).
    const visible = rows.map(r => (held(r.contentType) ? { ...r, blobUrl: undefined } : r));
    const shown = reuseRows(previousRows, visible);
    previousRows = new Map(shown.map(r => [r.card, r]));
    return shown;
  });

  const isLoading = (card: string) => !!loading()[card];

  /** Load a file for showing: nothing for a picture this note may not show yet (`imagesAllowed`). */
  const load = async (att: ShownAttachment) => {
    const key = opts.contentKey();
    if (held(att.contentType)) return;
    await fetchAndOpen(att, key);
  };

  /** Fetch and open a file's bytes under `key`, for showing (`load`) or saving (`download`). */
  const fetchAndOpen = async (att: ShownAttachment, key: Uint8Array | null) => {
    if (!key || loadedBlobs()[att.card] || loading()[att.card]) return;
    setLoading(prev => ({ ...prev, [att.card]: true }));
    try {
      // The copy kept for offline first (lib/fileCache: the ciphertext, under
      // this exact version of the row), then the server: the presigned R2 URL
      // (direct, fast), the authenticated proxy if that fails (CORS / network).
      // The kept copy is bytes in memory (fileCache.keptFile).
      const kept = await keptFile(att.id, att.card);
      const fromKept = kept !== null;
      let keeping: Promise<void> | null = null;
      let resp: Response | null;
      if (kept) {
        resp = new Response(kept);
      } else {
        // Offline, the fetch can throw rather than answer: out of reach either way.
        const fetched = await fetchAttachmentCiphertext(att.id).catch(() => null);
        if (fetched && att.size <= FILE_CACHE_MAX_ENTRY_BYTES) {
          // Small enough to keep for offline: the whole download first, kept,
          // and opened from that. Not a clone read alongside: the decrypt hands
          // each chunk's buffer to the worker, and WebKit gives a clone the very
          // same chunks, which arrive there emptied.
          const whole = await fetched.blob().catch(() => null);
          if (whole) keeping = keepFile(att.id, opts.noteId, att.card, whole);
          resp = whole ? new Response(whole) : null;
        } else {
          resp = fetched; // bigger ones stream, unkept
        }
      }
      if (!resp) {
        setUnavailable(prev => ({ ...prev, [att.card]: true }));
        return;
      }

      // Under the key that opened its metadata, and no other (a retired one for
      // a flagged file). Decrypted in the worker as it downloads, one chunk at
      // a time, straight into a Blob: reading the whole ciphertext into memory
      // first and then copying it twice more makes a 100 MB attachment fatal on
      // a phone.
      const dec = await decryptResponse(
        blobKeysFor(att.opened, key),
        resp,
        att.contentType || 'application/octet-stream',
      );
      if (!dec) {
        // Nothing that does not open is kept; a kept copy that does not is
        // dropped, and the server asked the next time.
        await keeping;
        await forgetFile(att.id);
        console.warn(fromKept ? 'A kept copy of an attachment did not open; dropped' : 'Failed to decrypt attachment content', att.id);
        return;
      }
      setUnavailable(prev => {
        if (!prev[att.card]) return prev;
        const next = { ...prev };
        delete next[att.card];
        return next;
      });

      // The list may have moved on while this downloaded: hold nothing for a
      // version of the row that is no longer shown.
      if (!opts.rows().some(a => cardOf(a) === att.card)) return;
      const blob = dec.blob;
      const blobUrl = URL.createObjectURL(blob);
      dropHeld(att.id, att.card); // an earlier version of this row, now superseded
      blobObjects[att.card] = blob;
      if (att.opened) heldMeta[att.card] = att.opened;
      setLoadedBlobs(prev => ({ ...prev, [att.card]: blobUrl }));
    } catch (e) {
      console.warn('Failed to decrypt attachment:', errorLine(e));
    } finally {
      setLoading(prev => {
        if (!prev[att.card]) return prev;
        const next = { ...prev };
        delete next[att.card];
        return next;
      });
    }
  };

  // Images up to the auto-load cap load as soon as the note opens, so the strip
  // shows them; bigger ones and videos load when opened (attachmentMedia.ts).
  // One out of reach is not tried again until the connection is back.
  createEffect(on([items, onlineTick] as const, ([list]) => {
    for (const att of list) {
      if (untrack(unavailable)[att.card]) continue;
      if (autoLoads({
        contentType: att.contentType, size: att.size, blobUrl: att.blobUrl,
        openedOk: !!att.opened, unconfirmed: att.unconfirmed,
      })) void load(att);
    }
  }));

  /** Add files to the note, one at a time, with a real progress bar. */
  /** Add files to the note; the ones added, with their ids (the others say why in `error`). */
  const upload = async (files: File[]): Promise<{ id: string; file: File }[]> => {
    if (files.length === 0 || readOnly()) return [];
    setError('');
    setStorageLimit(false);
    if (!(await opts.ensureNote())) return [];
    const key = opts.contentKey();
    if (!key) {
      setError(t('attachments.addFailed'));
      return [];
    }
    const added: { id: string; file: File }[] = [];
    try {
      for (const picked of files) {
        // A HEIC photo goes up as a JPEG where this browser can read it.
        setUploading(true);
        setProgress(null);
        const file = await prepareForUpload(picked, toJpeg);
        if (!fitsUploadLimit(file.size)) {
          setError(t('attachments.fileTooLarge', { count: 1, names: file.name }));
          continue;
        }
        let result;
        try {
          // Sealed with the per-note content key so share recipients can open it.
          result = await uploadFile(opts.noteId, file, key, (p) => setProgress(progressFill(p)));
        } catch (e) {
          setError(e instanceof Error
            ? t('attachments.uploadError', { message: e.message })
            : t('attachments.uploadErrorUnknown'));
          continue;
        }
        if (!result.success) {
          // The register call's only quota gate is storage: a 402 (or the
          // explicit code) means the user is out of free storage.
          if (result.status === 402 || result.errorCode === 'quota_storage_exceeded') {
            setStorageLimit(true);
            break;
          }
          setError(result.error || t('attachments.uploadFailed'));
          continue;
        }
        added.push({ id: result.id ?? '', file });
      }
    } finally {
      setUploading(false);
      setProgress(0);
      if (added.length > 0) await opts.refresh();
    }
    return added;
  };

  const download = async (att: ShownAttachment) => {
    setError(''); // a previous failure must not read as this one's verdict
    let url = att.blobUrl ?? loadedBlobs()[att.card];
    if (!url) {
      await fetchAndOpen(att, opts.contentKey());
      url = loadedBlobs()[att.card];
    }
    if (!url) {
      if (unavailable()[att.card]) setError(notHereText(navigator.onLine));
      return;
    }
    // Inside the Android shell an <a download> on a blob: URL does nothing
    // (there is no download UI and DownloadManager cannot fetch blob:), so hand
    // the bytes to the shell instead, not via fetch(blobUrl): connect-src in
    // the page's CSP does not include blob:, so that fetch throws. Use the Blob
    // object kept from decryption. Both failures report through `error()`, not
    // `alert()`: this branch only runs inside a shell, and an alert cannot be
    // seen there. On iOS the WebView implements no WKUIDelegate panel method,
    // so `alert()` is a silent no-op; on Android it renders as a stock system
    // dialog headed `The page at "https://…" says:`, the browser's chrome in
    // the middle of the app.
    if (shellSaveAvailable()) {
      try {
        const blob = blobObjects[att.card];
        const result = blob ? await shellSave(att.filename, att.contentType, blob) : 'failed';
        if (shellSaveOk(result)) { markSeen(att.card); return; }
        setError(result === 'too-large'
          ? t('attachments.tooLargeToSave')
          : t('attachments.saveFailed'));
      } catch (e) {
        // console.error is forwarded to logcat by the shell; an unhandled
        // rejection here would be invisible.
        console.error('shell save failed:', errorLine(e));
        setError(t('attachments.savingFailed', { message: e instanceof Error ? e.message : String(e) }));
      }
      return;
    }
    const a = document.createElement('a');
    a.href = url;
    a.download = att.filename;
    a.click();
    markSeen(att.card);
  };

  /** Delete one attachment, after asking. True when it was deleted. */
  const remove = async (attId: string): Promise<boolean> => {
    if (readOnly()) return false;
    if (!(await confirmAction({
      message: t('attachments.deleteQuestion'),
      detail: t('attachments.deleteDetail'),
      confirmLabel: t('attachments.deleteConfirm'),
      destructive: true,
    }))) return false;
    await apiRequest(`/api/v1/attachments/${attId}`, { method: 'DELETE' });
    dropHeld(attId);
    void forgetFile(attId);
    opts.onRemoved?.(attId);
    await opts.refresh();
    return true;
  };

  // "Keep file" on a flagged card: re-seals exactly the bytes and metadata this
  // page opened and the person saw, under the note's current key. The open note
  // re-reads its list when it lands (attachmentsResealed).
  const keep = async (att: ShownAttachment) => {
    const key = opts.contentKey();
    if (!key || readOnly()) return;
    setError('');
    setKeeping(att.card);
    try {
      const blob = blobObjects[att.card];
      const opened = heldMeta[att.card];
      const ok = await keepAttachment({
        noteId: opts.noteId,
        attachmentId: att.id,
        seen: !!seen()[att.card],
        held: blob && opened ? { blob, opened } : undefined,
        currentKey: key,
      });
      if (!ok) setError(keepAttachmentFailed());
    } catch (e) {
      console.warn('[note] keep attachment failed', att.id, errorLine(e));
      setError(keepAttachmentFailed());
    } finally {
      setKeeping(null);
    }
  };

  /** The busy bar, with no figure yet, while files are still on their way in
   *  (a share being read from the app). upload() takes the bar over. */
  const busy = (on: boolean) => {
    setUploading(on);
    setProgress(on ? null : 0);
  };

  return {
    items, load, isLoading, upload, download, remove, keep,
    seen, markSeen, keeping,
    uploading, progress, error, setError, storageLimit, busy, unavailable,
    blobOf, pdfThumb,
    /** PDF cards' first pages; none while the note's pictures may not show. */
    pdfThumbs: () => (imagesAllowed() ? pdfThumbs() : {}),
    /** Whether the note's pictures may show (`imagesAllowed`). */
    imagesAllowed,
    /** Files are only shown and saved here (`readOnly`). */
    readOnly,
  };
}
