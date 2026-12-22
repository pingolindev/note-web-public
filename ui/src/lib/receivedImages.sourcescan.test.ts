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

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * Where a received note's pictures are kept back until the reader accepts them
 * (lib/receivedImages.ts). These tests run without a DOM, so the wiring is
 * pinned in the source: every place a picture of a note can show asks.
 */
const SRC = join(__dirname, '..');
const read = (path: string) => readFileSync(join(SRC, path), 'utf8');

describe("a received note's pictures, held until accepted", () => {
  it('the attachment store loads, previews and draws no picture the note may not show', () => {
    const store = read('lib/attachmentStore.ts');
    expect(store).toContain('const held = (contentType: string) => isVisual(contentType) && !imagesAllowed();');
    expect(store).toContain('const visible = rows.map(r => (held(r.contentType) ? { ...r, blobUrl: undefined } : r));');
    expect(store).toContain('const shown = reuseRows(previousRows, visible);');
    expect(store).toMatch(/const load = async \(att: ShownAttachment\) => \{\s*const key = opts\.contentKey\(\);\s*if \(held\(att\.contentType\)\) return;/);
    expect(store).toContain("if (!file || thumbTried.has(att.card) || !imagesAllowed()) return;");
    expect(store).toContain('pdfThumbs: () => (imagesAllowed() ? pdfThumbs() : {}),');
    // Saving stays the reader's own act.
    expect(store).toMatch(/const download = async[\s\S]{0,400}await fetchAndOpen\(att, opts\.contentKey\(\)\);/);
  });

  it("the note window asks the reader's acceptance, and shows no viewer, PDF or inline picture without it", () => {
    const modal = read('components/NoteModal.tsx');
    expect(modal).toContain('imagesAllowed: () => receivedImagesStore.shown(props.note),');
    expect(modal).toContain('<Show when={viewerAt() !== null && attachmentStore.imagesAllowed()}>');
    expect(modal).toContain('<Show when={attachmentStore.imagesAllowed() && pdfOpen()}>');
    expect(modal).toContain("if (isVisual(att.contentType) && !attachmentStore.imagesAllowed()) { out[id] = { state: imagesHiddenText() }; continue; }");
    expect(modal).toContain('if (att && isVisual(att.contentType) && !attachmentStore.imagesAllowed()) return;');
    expect(modal).toContain('held={picturesHeld()}');
    expect(modal).toContain('imagesHeld={picturesHeld()}');
    expect(modal).toContain('const showImages = () => receivedImagesStore.show(noteId);');
  });

  it("a card shows no cover until the reader accepts the note's pictures", () => {
    const card = read('components/NoteCard.tsx');
    expect(card).toContain('receivedImagesStore.shown(props.note) ? props.note.cover?.data ?? null : null');
    expect(card).toContain('props.note.cover && props.note.hasAttachments && receivedImagesStore.shown(props.note) && coverUrl()');
  });

  it('the strip and the Attachments dialog say so, with Show images, and the strip shows no tiles', () => {
    const strip = read('components/AttachmentStrip.tsx');
    expect(strip).toContain('<Show when={props.held}>');
    expect(strip).toContain('<Show when={!props.held && props.media.length > 0}>');
    expect(strip).toContain('{imagesHiddenText()}');
    expect(strip).toContain('{showImagesText()}');
    const dialog = read('components/AttachmentButton.tsx');
    expect(dialog).toContain('<Show when={props.imagesHeld}>');
    expect(dialog).toContain('{showImagesText()}');
  });

  it("the reader's choices are kept per account on this device", () => {
    const store = read('stores/receivedImages.ts');
    expect(store).toContain("const STORE_KEY = 'pingolin_note_images_shown';");
    expect(store).toContain('scopedGetItem(STORE_KEY)');
    expect(store).toContain('scopedSetItem(STORE_KEY, JSON.stringify(next))');
    expect(store).toContain("ownNotebook: (id) => notebooksStore.notebookOpenedVia(id) === 'vault',");
    expect(store).toContain('acceptedNotebook: (id) => notebooksStore.isNotebookAccepted(id),');
  });
});
