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
import { describe, expect, it } from 'vitest';
import { parseGoogleKeepZip } from './googleKeepZip';
import type { ImportedNote } from '../types';

/** A Google Takeout Keep export, read with the files its notes name. */

async function takeout(files: Record<string, string | Uint8Array>): Promise<Blob> {
  const zip = new JSZip();
  for (const [path, data] of Object.entries(files)) zip.file(path, data);
  return new Blob([(await zip.generateAsync({ type: 'uint8array' })) as BlobPart]);
}

async function notesOf(file: Blob): Promise<ImportedNote[]> {
  const notes: ImportedNote[] = [];
  for await (const ev of parseGoogleKeepZip(file)) if (ev.kind === 'note') notes.push(ev.note);
  return notes;
}

const keepNote = (title: string, attachments?: unknown) => JSON.stringify({
  title, textContent: `${title} text`, isTrashed: false, isPinned: false, isArchived: false,
  userEditedTimestampUsec: 1700000000000000, ...(attachments ? { attachments } : {}),
});

describe('Keep notes come with their files', () => {
  it('the files a note names, from its folder, with their bytes and types', async () => {
    const photo = new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]);
    const voice = new Uint8Array([9, 9, 9]);
    const file = await takeout({
      'Takeout/Keep/Trip.json': keepNote('Trip', [
        { filePath: 'a1b2.jpg', mimetype: 'image/jpeg' },
        { filePath: 'rec1.3gp', mimetype: 'audio/3gpp' },
      ]),
      'Takeout/Keep/a1b2.jpg': photo,
      'Takeout/Keep/rec1.3gp': voice,
      'Takeout/Keep/Plain.json': keepNote('Plain'),
    });
    const notes = await notesOf(file);
    const trip = notes.find(n => n.title === 'Trip')!;
    expect(trip.attachments!.map(a => [a.name, a.type])).toEqual([['a1b2.jpg', 'image/jpeg'], ['rec1.3gp', 'audio/3gpp']]);
    const read = await trip.attachments![0].read();
    expect(new Uint8Array(await read!.arrayBuffer())).toEqual(photo);
    expect(notes.find(n => n.title === 'Plain')!.attachments).toBeUndefined();
  });

  it('finds a file Takeout named with another extension', async () => {
    const file = await takeout({
      'Takeout/Keep/Note.json': keepNote('Note', [{ filePath: 'c3d4.jpg', mimetype: 'image/jpeg' }]),
      'Takeout/Keep/c3d4.jpeg': new Uint8Array([1]),
    });
    const [note] = await notesOf(file);
    expect(note.attachments!.map(a => a.name)).toEqual(['c3d4.jpeg']);
  });

  it('leaves out a file that is not there, or a name that leaves the folder', async () => {
    const file = await takeout({
      'Takeout/Keep/Note.json': keepNote('Note', [
        { filePath: 'missing.png', mimetype: 'image/png' },
        { filePath: '../secret.jpg', mimetype: 'image/jpeg' },
        { filePath: 'sub/x.jpg', mimetype: 'image/jpeg' },
        { mimetype: 'image/jpeg' },
      ]),
      'Takeout/secret.jpg': new Uint8Array([1]),
      'Takeout/Keep/sub/x.jpg': new Uint8Array([1]),
    });
    const [note] = await notesOf(file);
    expect(note.attachments).toBeUndefined();
  });

  it('a note in another folder finds its files there', async () => {
    const file = await takeout({
      'Keep/A.json': keepNote('A', [{ filePath: 'p.png', mimetype: 'image/png' }]),
      'Keep/p.png': new Uint8Array([7]),
      'Other/p.png': new Uint8Array([8]),
    });
    const [note] = await notesOf(file);
    const blob = await note.attachments![0].read();
    expect(new Uint8Array(await blob!.arrayBuffer())).toEqual(new Uint8Array([7]));
  });
});
