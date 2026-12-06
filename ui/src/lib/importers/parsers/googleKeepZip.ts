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

import JSZip from 'jszip';
import type { ImportProgress, ImportedAttachment, ImportedNote, ImportedChecklistItem } from '../types';
import { keepColor } from '../colorMap';

/**
 * Parse a Google Takeout `Keep.zip` export. The Takeout layout puts
 * one JSON file per note under `Takeout/Keep/*.json`, and the note's files
 * (photos, drawings, voice notes) beside it, named in its `attachments`
 * (`filePath`, `mimetype`). Those go with the note, and the pipeline uploads
 * the kinds Note takes (photos and drawings; not voice notes) into it.
 *
 * Mirrors the Note Android app's GoogleKeepParser, which predates the files.
 */
export async function* parseGoogleKeepZip(file: Blob): AsyncGenerator<ImportProgress> {
  let zip: JSZip;
  try {
    // Bytes, not the Blob: JSZip reads the whole file either way, and a Blob
    // needs FileReader, which only a browser has.
    zip = await JSZip.loadAsync(await file.arrayBuffer());
  } catch {
    yield { kind: 'error', message: "Couldn't open that file. Pick the .zip file from Google Takeout." };
    return;
  }

  const jsonEntries = Object.values(zip.files).filter(
    (entry) => !entry.dir && entry.name.toLowerCase().endsWith('.json'),
  );
  const files = fileIndex(zip);

  let count = 0;
  for (const entry of jsonEntries) {
    let raw: string;
    try {
      raw = await entry.async('string');
    } catch {
      continue;
    }
    const parsed = parseKeepNote(raw);
    if (!parsed) continue;
    const { note, attachments } = parsed;
    const dir = entry.name.slice(0, entry.name.lastIndexOf('/') + 1);
    const found = attachments.map(a => keepFile(files, dir, a)).filter((a): a is ImportedAttachment => a !== null);
    if (found.length > 0) note.attachments = found;
    count++;
    yield { kind: 'parsing', current: count, total: jsonEntries.length, currentTitle: note.title };
    yield { kind: 'note', note };
  }

  yield { kind: 'done', total: count };
}

/** A Keep note's file, as its JSON names it. */
interface KeepFileRef { filePath: string; mimetype: string }

/** The zip's files (not the notes' JSON), by folder and name, and by folder and base name. */
function fileIndex(zip: JSZip): { exact: Map<string, JSZip.JSZipObject>; base: Map<string, JSZip.JSZipObject> } {
  const exact = new Map<string, JSZip.JSZipObject>();
  const base = new Map<string, JSZip.JSZipObject>();
  for (const entry of Object.values(zip.files)) {
    if (entry.dir || /\.(json|html)$/i.test(entry.name)) continue;
    exact.set(entry.name.toLowerCase(), entry);
    base.set(entry.name.toLowerCase().replace(/\.[^./]*$/, ''), entry);
  }
  return { exact, base };
}

/**
 * The file a note names, in the note's folder. Takeout sometimes writes the
 * name with another extension than the file has (`.jpg` for a `.jpeg`), so a
 * miss looks for the same name with any extension.
 */
function keepFile(
  files: ReturnType<typeof fileIndex>,
  dir: string,
  ref: KeepFileRef,
): ImportedAttachment | null {
  const path = (dir + ref.filePath).toLowerCase();
  const entry = files.exact.get(path) ?? files.base.get(path.replace(/\.[^./]*$/, ''));
  if (!entry) return null;
  const name = entry.name.slice(entry.name.lastIndexOf('/') + 1);
  return {
    name,
    type: ref.mimetype,
    read: async () => {
      try {
        return new Blob([(await entry.async('uint8array')) as BlobPart], { type: ref.mimetype });
      } catch {
        return null;
      }
    },
  };
}

function parseKeepNote(json: string): { note: ImportedNote; attachments: KeepFileRef[] } | null {
  let obj: any;
  try {
    obj = JSON.parse(json);
  } catch {
    return null;
  }
  if (obj.isTrashed === true) return null;

  const title: string = obj.title ?? '';
  const hasList = Array.isArray(obj.listContent) && obj.listContent.length > 0;

  let noteType: 'text' | 'checklist' = 'text';
  let body = '';
  let checklistItems: ImportedChecklistItem[] | null = null;

  if (hasList) {
    noteType = 'checklist';
    checklistItems = obj.listContent.map((it: any) => ({
      text: typeof it.text === 'string' ? it.text : '',
      checked: !!it.isChecked,
    }));
    body = checklistItems!
      .map((i) => `${i.checked ? '[x]' : '[ ]'} ${i.text}`)
      .join('\n');
  } else {
    body = obj.textContent ?? '';
  }

  const labels: string[] = Array.isArray(obj.labels)
    ? obj.labels.map((l: any) => l?.name).filter(Boolean)
    : [];

  const tsUsec = typeof obj.userEditedTimestampUsec === 'number'
    ? obj.userEditedTimestampUsec
    : null;
  const tsMs = tsUsec !== null ? Math.floor(tsUsec / 1000) : null;

  const attachments: KeepFileRef[] = Array.isArray(obj.attachments)
    ? obj.attachments
      .filter((a: any) => a && typeof a.filePath === 'string' && a.filePath && !/[\\/]|\.\./.test(a.filePath))
      .map((a: any) => ({ filePath: a.filePath, mimetype: typeof a.mimetype === 'string' ? a.mimetype : '' }))
    : [];

  return {
    note: {
      title,
      body,
      noteType,
      checklistItems,
      labels,
      color: keepColor(obj.color),
      isPinned: !!obj.isPinned,
      isArchived: !!obj.isArchived,
      createdAt: tsMs,
      updatedAt: tsMs,
    },
    attachments,
  };
}
