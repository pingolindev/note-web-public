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
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * Wiring, read from the source (the repo has no DOM tests; the rules
 * themselves are unit-tested in attachmentTrust.test.ts and
 * attachmentUpload.test.ts). What must not drift:
 *  - a blob opens only under blobKeysFor (the page, and a backup's export of
 *    the files whose metadata opened under the note's own key) or the previous
 *    key alone (the re-key), never under a list that adds the retired keys; a
 *    sealed backup's files open under that backup's own files key;
 *  - the retired store is read only by the page's lazy opener and the export's
 *    filename list;
 *  - "seen" is marked only by an image's load, a video's play, and a download
 *    or shell save that started, never by the automatic preview load;
 *  - Keep hands over the held bytes with the metadata they opened with, and the
 *    note's CURRENT key; every re-seal goes through the one seal-and-swap;
 *  - the open note re-reads its list after a re-seal.
 */

const SRC = join(__dirname, '..');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(name) && !/\.(test|spec)\.tsx?$/.test(name) ? [path] : [];
  });
}

/** `file: code` for every line matching `pattern`, comments aside. */
function uses(pattern: RegExp): string[] {
  return sources(SRC).flatMap((path) =>
    readFileSync(path, 'utf8').split('\n').flatMap((line) => {
      const code = line.trim();
      if (code.startsWith('//') || code.startsWith('*') || code.startsWith('/*') || code.startsWith('{/*')) return [];
      return pattern.test(code) ? [`${relative(SRC, path)}: ${code}`] : [];
    }));
}

const read = (file: string) => readFileSync(join(SRC, file), 'utf8');

describe('which keys open an attachment', () => {
  it('a blob opens only under blobKeysFor on the page, and the previous key alone in the re-key', () => {
    expect(uses(/decryptResponse\(/).filter((u) => !/export async function decryptResponse\(/.test(u))).toEqual([
      'lib/attachmentStore.ts: const dec = await decryptResponse(',
      'lib/attachmentUpload.ts: const dec = await decryptResponse([oldKey], resp);',
      "lib/backupFiles.ts: const dec = resp ? await decryptResponse(blobKeysFor(c.opened, c.key), resp, c.type || 'application/octet-stream') : null;",
      "lib/backupFiles.ts: const dec = await decryptResponse([filesKey], new Response(blob), file.type || 'application/octet-stream');",
    ]);
    // The backup export carries only files whose metadata opened under the
    // note's own key: opened with NO retired keys, and a flagged one skipped.
    const backup = read('lib/backupFiles.ts');
    expect(backup).toMatch(/const opened = openAttachmentMeta\(att, note\.id, note\.key, \(\) => \[\]\);\n\s*if \(!opened \|\| opened\.unconfirmed\) continue;/);
    const store = read('lib/attachmentStore.ts');
    expect(store).toMatch(/const dec = await decryptResponse\(\n\s*blobKeysFor\(att\.opened, key\),\n/);
    // …where `key` is the note's CURRENT content key, read as the load starts.
    expect(store).toMatch(/const load = async \(att: ShownAttachment\) => \{\n\s*const key = opts\.contentKey\(\);/);
  });

  it('the retired store is read only by the page’s lazy opener and the export’s filename list', () => {
    expect(uses(/getRetained\(/).filter((u) => !/export function getRetained\(/.test(u))).toEqual([
      'lib/attachmentStore.ts: const retired = () => (retained ??= getRetained(opts.noteId));',
      'lib/backupExport.ts: if (retained === null) retained = getRetained(n.id);',
    ]);
    // …and the re-key module does not even import it.
    expect(read('lib/attachmentUpload.ts')).not.toMatch(/retainedKeys/);
  });
});

describe('the flag', () => {
  it('a card is flagged exactly when its metadata opened only under a retired key, and shows the notice', () => {
    const store = read('lib/attachmentStore.ts');
    expect(store).toMatch(/const key = opts\.contentKey\(\);\n\s*if \(!key\) return \[\];/);
    expect(store).toMatch(/const opened = openAttachmentMeta\(att, opts\.noteId, key, retired\);/);
    expect(store).toMatch(/blobUrl: blobs\[card\],\n\s*opened,\n\s*unconfirmed: opened\.unconfirmed,\n/);
    expect(read('components/AttachmentButton.tsx')).toMatch(
      /<Show when=\{att\.unconfirmed\}>\n\s*<div class="notice-warning attachment-unconfirmed">\n\s*<div class="attachment-unconfirmed-title">\{unconfirmedAttachmentTitle\(\)\}<\/div>\n\s*<div>\{unconfirmedAttachmentBody\(\)\}<\/div>/,
    );
  });
});

describe('"seen" and "Keep file"', () => {
  it('seen is marked by an image load, a video play, a shell save handed over, and a download started — only', () => {
    // (sharesInbox has an unrelated markSeen of its own.) The image strip and
    // the viewer show only files that opened under the current key, so they
    // never mark anything seen; they are in the filter to pin exactly that.
    const attachmentFiles = /^(components\/Attachment(Button|Strip|Viewer)\.tsx|lib\/attachmentStore\.ts)/;
    expect(uses(/markSeen\(/).filter((u) => attachmentFiles.test(u)).sort()).toEqual([
      'components/AttachmentButton.tsx: onLoad={() => store.markSeen(att.card)}',
      'components/AttachmentButton.tsx: onPlay={() => store.markSeen(att.card)}',
      'lib/attachmentStore.ts: if (shellSaveOk(result)) { markSeen(att.card); return; }',
      'lib/attachmentStore.ts: markSeen(att.card);',
    ]);
    expect(read('lib/attachmentStore.ts')).toMatch(/a\.click\(\);\n\s*markSeen\(att\.card\);\n/);
    const src = read('components/AttachmentButton.tsx');
    expect(src).toMatch(/<img\n\s*class="attachment-preview-img"[^\n]*\n\s*onLoad=\{\(\) => store\.markSeen\(att\.card\)\}/);
    expect(src).toMatch(/<video\n\s*class="attachment-preview-video"[^\n]*\n\s*onPlay=\{\(\) => store\.markSeen\(att\.card\)\}/);
  });

  it('Keep is offered from keepOffered on a flagged card, and hands over the held pair and the CURRENT key', () => {
    const src = read('lib/attachmentStore.ts');
    expect(uses(/keepOffered\(/).filter((u) => /AttachmentButton/.test(u))).toEqual([
      'components/AttachmentButton.tsx: <Show when={keepOffered({ unconfirmed: att.unconfirmed, held: !!att.blobUrl, seen: !!store.seen()[att.card] })}>',
    ]);
    expect(uses(/\.keep\(att\)/)).toEqual([
      'components/AttachmentButton.tsx: <button class="btn" disabled={store.keeping() === att.card} onClick={() => void store.keep(att)}>',
    ]);
    expect(uses(/keepAttachment\(/).filter((u) => !/export async function keepAttachment\(/.test(u))).toEqual([
      'lib/attachmentStore.ts: const ok = await keepAttachment({',
    ]);
    // The CURRENT key, read as Keep starts.
    expect(src).toMatch(/const keep = async \(att: ShownAttachment\) => \{\n\s*const key = opts\.contentKey\(\);/);
    expect(src).toMatch(
      /const blob = blobObjects\[att\.card\];\n\s*const opened = heldMeta\[att\.card\];\n\s*const ok = await keepAttachment\(\{\n\s*noteId: opts\.noteId,\n\s*attachmentId: att\.id,\n\s*seen: !!seen\(\)\[att\.card\],\n\s*held: blob && opened \? \{ blob, opened \} : undefined,\n\s*currentKey: key,\n\s*\}\);/,
    );
    // The pair is held together, from the load that opened those bytes.
    expect(src).toMatch(/blobObjects\[att\.card\] = blob;\n\s*if \(att\.opened\) heldMeta\[att\.card\] = att\.opened;/);
  });

  it('every re-seal goes through the one seal-and-swap', () => {
    expect(uses(/sealAndSwap\(/)).toEqual([
      'lib/attachmentUpload.ts: async function sealAndSwap(',
      'lib/attachmentUpload.ts: if (await sealAndSwap(noteId, att.id, dec.blob, metaJson, newKey)) {',
      'lib/attachmentUpload.ts: const ok = await sealAndSwap(k.noteId, k.attachmentId, k.held.blob, k.held.opened.json, k.currentKey);',
    ]);
    expect(uses(/rekeyAttachment\(/)).toEqual([
      'lib/attachmentUpload.ts: return rekeyAttachment(attachmentId, {',
      'lib/attachmentUpload.ts: export async function rekeyAttachment(',
    ]);
  });
});

describe('after a re-seal', () => {
  it('the open note re-reads its attachment list, from the server only', () => {
    // A list kept for offline (lib/fileCache) holds the rows from before the
    // re-seal, so it must not answer here.
    expect(read('components/NoteModal.tsx')).toMatch(
      /createEffect\(on\(attachmentsResealed, \(r\) => \{\n\s*if \(!r \|\| r\.noteId\.toLowerCase\(\) !== noteId\.toLowerCase\(\)\) return;\n\s*listNoteAttachments\(noteId\)\.then\(listed => \{\n\s*if \(listed && !listed\.offline\) setAttachments\(listed\.rows\);/,
    );
  });
});
