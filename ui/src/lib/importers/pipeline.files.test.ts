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

import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The files that come with imported notes (pipeline.addFiles): uploaded into
 * the note the run just made, under its content key and through the run's
 * write budget, then the note says it has them, with its first image on its
 * card. A note that was already here gets nothing; storage running out stops
 * the rest; a file that is not what the backup says is left out.
 */

const ME = '0e0e0e0e-0000-4000-8000-00000000000e';
const ID = '11111111-1111-4111-8111-111111111111';

const apiRequest = vi.fn();
vi.mock('../apiClient', () => ({ apiRequest: (...a: unknown[]) => apiRequest(...a) }));
vi.mock('../crypto', () => ({
  isCryptoReady: () => true,
  generateContentKey: () => new Uint8Array(32).fill(7),
  wrapContentKeyWithVault: () => ({ wrappedKey: 'w', nonce: 'wn' }),
  encryptWithContentKey: (plaintext: string) => ({ ciphertext: plaintext, nonce: 'n' }),
}));
vi.mock('../../stores/notes', () => ({ notesStore: { sync: async () => {} } }));
vi.mock('../account', async (orig) => {
  const real = await orig<typeof import('../account')>();
  return { ...real, getTabAccount: () => ME };
});
const uploadFile = vi.fn();
vi.mock('../attachmentUpload', async (orig) => {
  const real = await orig<typeof import('../attachmentUpload')>();
  return { ...real, uploadFile: (...a: unknown[]) => uploadFile(...a) };
});
vi.mock('../noteCover', () => ({
  makeCover: async (_url: string, attachmentId: string) =>
    ({ attachment_id: attachmentId, mime: 'image/jpeg', data: 'AAAA', w: 1, h: 1 }),
}));

const { ingestProgress, importType } = await import('./pipeline');
const { importFileLines } = await import('./types');
type ImportedNote = import('./types').ImportedNote;
type ImportedAttachment = import('./types').ImportedAttachment;
type ImportState = import('./types').ImportState;

const file = (name: string, type: string, bytes = new Uint8Array([1, 2, 3])): ImportedAttachment =>
  ({ name, type, read: async () => new Blob([bytes as BlobPart], { type }) });
const note = (attachments: ImportedAttachment[], over: Partial<ImportedNote> = {}): ImportedNote => ({
  title: 'Trip', body: 'b', noteType: 'text', checklistItems: null, labels: [], color: null,
  isPinned: false, isArchived: false, createdAt: null, updatedAt: null, attachments, ...over,
} as ImportedNote);

async function run(n: ImportedNote) {
  let done: Extract<ImportState, { kind: 'complete' }> | null = null;
  await ingestProgress((async function* () {
    yield { kind: 'note' as const, note: n };
    yield { kind: 'done' as const, total: 1 };
  })(), s => { if (s.kind === 'complete') done = s; });
  return done! as Extract<ImportState, { kind: 'complete' }>;
}

let createdIds: string[] = [];
const puts = () => apiRequest.mock.calls.filter(c => c[1]?.method === 'PUT');

beforeEach(() => {
  vi.clearAllMocks();
  createdIds = [];
  let n = 0;
  uploadFile.mockImplementation(async () => ({ success: true, id: `att-${++n}` }));
  apiRequest.mockImplementation(async (url: string, opts?: { method?: string; body?: { id: string } }) => {
    if (opts?.method === 'POST' && url === '/api/v1/items') {
      createdIds.push(opts.body!.id);
      return { success: true, data: { id: opts.body!.id, version: 1 } };
    }
    if (opts?.method === 'PUT') return { success: true, data: { version: 2 } };
    return { success: false, status: 404 };
  });
});

describe('the files that come with an imported note', () => {
  it('go into the note just made, under its key, through the write budget; then it says it has them', async () => {
    const r = await run(note([
      file('photo.jpg', 'image/jpeg'),
      file('voice.3gp', 'audio/3gpp'),
      file('scan.pdf', ''),
    ]));
    expect(createdIds).toHaveLength(1);
    const id = createdIds[0];
    expect(uploadFile).toHaveBeenCalledTimes(2);
    const [[noteId, photo, key, , send], [, pdf]] = uploadFile.mock.calls as [string, File, Uint8Array, unknown, (c: () => Promise<unknown>) => Promise<unknown>][];
    expect(noteId).toBe(id);
    expect([photo.name, photo.type]).toEqual(['photo.jpg', 'image/jpeg']);
    expect([pdf.name, pdf.type]).toEqual(['scan.pdf', 'application/pdf']);
    expect(key).toEqual(new Uint8Array(32).fill(7));
    // The budget sends the call and hands back its answer.
    expect(await send(async () => ({ success: true, data: 'x' }))).toEqual({ success: true, data: 'x' });
    const [put] = puts();
    expect(put[0]).toBe(`/api/v1/items/${id}`);
    expect(put[1].body.expected_version).toBe(1);
    const content = JSON.parse(put[1].body.encrypted_content);
    expect(content.has_attachments).toBe(true);
    expect(content.cover.attachment_id).toBe('att-1');
    expect(content.title).toBe('Trip');
    expect(r.files).toEqual({ added: 2, skipped: 1, failed: 0, storageFull: false });
  });

  it("point the text's images at the files' new ids (a restore)", async () => {
    const OLD = '3f6c0b2a-1d4e-4c8b-9a7f-2e5d6c8b1a04';
    const GONE = 'b1e2c3d4-5f60-4718-8a9b-0c1d2e3f4a5b';
    const unreadable: ImportedAttachment = { name: 'lost.jpg', type: 'image/jpeg', read: async () => null, id: GONE };
    await run(note([{ ...file('p.jpg', 'image/jpeg'), id: OLD }, unreadable], {
      body: `Before\n![p.jpg](attachment:${OLD})\n![lost.jpg](attachment:${GONE})\nAfter`,
    }));
    const content = JSON.parse(puts()[0][1].body.encrypted_content);
    // The file that went up has its new id; the one that did not keeps its old one.
    expect(content.body).toBe(`Before\n![p.jpg](attachment:att-1)\n![lost.jpg](attachment:${GONE})\nAfter`);
  });

  it('stop at a full storage, and say how many did not go', async () => {
    uploadFile.mockImplementation(async () => ({ success: false, status: 402, errorCode: 'quota_storage_exceeded' }));
    const r = await run(note([file('a.jpg', 'image/jpeg'), file('b.jpg', 'image/jpeg'), file('c.jpg', 'image/jpeg')]));
    expect(uploadFile).toHaveBeenCalledTimes(1);
    expect(puts()).toHaveLength(0);
    expect(r.files).toEqual({ added: 0, skipped: 0, failed: 3, storageFull: true });
  });

  it('leave out a file that cannot be read, or is not what the backup says it is', async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const sha = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('');
    const r = await run(note([
      { name: 'gone.jpg', type: 'image/jpeg', read: async () => null },
      { ...file('ok.jpg', 'image/jpeg', bytes), sha256: sha },
      { ...file('swapped.jpg', 'image/jpeg', new Uint8Array([9])), sha256: sha },
    ]));
    expect((uploadFile.mock.calls as [string, File][]).map(c => c[1].name)).toEqual(['ok.jpg']);
    expect(r.files).toEqual({ added: 1, skipped: 0, failed: 2, storageFull: false });
  });

  it('do not go into a note that was already here', async () => {
    apiRequest.mockImplementation(async (url: string, opts?: { method?: string }) => {
      if (opts?.method === 'POST') return { success: false, status: 409, error: 'An item with this id already exists' };
      if (url === `/api/v1/items/${ID}`) return { success: true, data: { id: ID, user_id: ME, deleted: false } };
      return { success: false, status: 404 };
    });
    const r = await run(note([file('a.jpg', 'image/jpeg')], { id: ID }));
    expect(r.present).toBe(1);
    expect(uploadFile).not.toHaveBeenCalled();
    expect(r.files).toBeUndefined();
  });
});

describe('what goes up, and what the page says', () => {
  it('takes the kinds of file Note takes, by type or by name', () => {
    expect(importType('a.jpg', 'image/jpeg')).toBe('image/jpeg');
    expect(importType('a.JPEG', '')).toBe('image/jpeg');
    expect(importType('a.png', 'application/octet-stream')).toBe('image/png');
    expect(importType('scan.pdf', '')).toBe('application/pdf');
    expect(importType('a.jpg', 'image/jpeg; charset=binary')).toBe('image/jpeg');
    expect(importType('rec.3gp', 'audio/3gpp')).toBeNull();
    expect(importType('a.zip', '')).toBeNull();
  });

  it('a line for each kind of outcome, and none without files', () => {
    expect(importFileLines(undefined)).toEqual([]);
    expect(importFileLines({ added: 1, skipped: 2, failed: 0, storageFull: false }))
      .toEqual(['Added 1 file.', "Left out 2 files of a kind Note doesn't take."]);
    expect(importFileLines({ added: 3, skipped: 0, failed: 1, storageFull: false }))
      .toEqual(['Added 3 files.', "Couldn't add 1 file."]);
    expect(importFileLines({ added: 0, skipped: 0, failed: 4, storageFull: true }))
      .toEqual(["Your storage is full, so 4 files weren't added."]);
  });
});
