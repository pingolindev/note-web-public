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

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * The backup export (lib/backupExport.ts), which Settings' Export and the
 * waiting screen's "Save my notes" share: the file it writes from what the
 * caller passes, and what it says when the file doesn't reach the user.
 */
const apiRequest = vi.fn();
vi.mock('./apiClient', () => ({ apiRequest: (...a: unknown[]) => apiRequest(...a) }));
let inShell = false;
const shellSave = vi.fn();
vi.mock('./shellSave', () => ({
  SHELL_SAVE_PARTS_MAX_BYTES: 512 * 1024 * 1024,
  shellSaveAvailable: () => inShell,
  shellSave: (...a: unknown[]) => shellSave(...a),
  shellSaveOk: (r: string) => r === 'saved' || r === 'handed',
}));
const packBackupFiles = vi.fn();
vi.mock('./backupFiles', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./backupFiles')>()),
  packBackupFiles: (...a: unknown[]) => packBackupFiles(...a),
}));
vi.mock('./crypto', () => ({
  unwrapContentKeyWithVault: (wrap: string) => (wrap === 'opens' ? new Uint8Array(32).fill(3) : null),
  decryptWithContentKey: (d: { ciphertext: string }) => d.ciphertext,
}));
vi.mock('./retainedKeys', () => ({ getRetained: () => [] }));

import { exportBackup, type BackupSource } from './backupExport';

const note = (id: string, over: Record<string, unknown> = {}) => ({
  id, title: `title ${id}`, body: 'body', noteType: 'text', color: null, isPinned: false, isArchived: false,
  labels: ['art'], sortOrder: 0, editMode: 'rich', notebookId: 'nb-1', hasAttachments: false,
  version: 1, createdAt: '2026-10-01T00:00:00Z', updatedAt: '2026-10-02T00:00:00Z', deleted: false,
  wrappedContentKey: 'opens', wrappedContentKeyNonce: 'n', ...over,
}) as unknown as BackupSource['notes'][number];

const source = (over: Partial<BackupSource> = {}): BackupSource => ({
  notes: [note('n1'), note('n2', { noteType: 'checklist', checklistItems: [{ text: 'milk', checked: false }] })],
  undecryptableNoteIds: [],
  notebooks: [{ id: 'nb-1', name: 'School', noteCount: 2 } as { id: string; name: string }],
  labelColors: { art: '#ff0000' },
  editorModes: { n1: 'markdown' },
  notebookShares: { 'nb-1': [{ email: 'friend@example.test', permission: 'view', publicKey: 'k' } as { email: string; permission: 'view' }] },
  reminders: [
    { id: 'r1', itemId: 'n1', triggerAt: '2026-12-01T09:00:00Z', repeatRule: null, dismissed: false },
    { id: 'r2', itemId: 'n2', triggerAt: '2026-11-01T09:00:00Z', repeatRule: null, dismissed: true },
  ],
  ...over,
});

let downloads: { name: string; file: Blob }[];
const opts = { passphrase: '', includeFiles: false };

beforeEach(() => {
  inShell = false;
  apiRequest.mockReset();
  shellSave.mockReset();
  packBackupFiles.mockReset();
  downloads = [];
  let last: Blob | null = null;
  vi.spyOn(URL, 'createObjectURL').mockImplementation((b: Blob | MediaSource) => { last = b as Blob; return 'blob:x'; });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  vi.stubGlobal('document', {
    createElement: () => {
      const a = { href: '', download: '', click: () => downloads.push({ name: a.download, file: last! }) };
      return a;
    },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const written = async () => JSON.parse(await downloads[0].file.text());

describe('the backup file', () => {
  it('holds the notes and the organisation the caller passed, and says it is complete', async () => {
    expect(await exportBackup(source(), opts)).toEqual({ ok: true });
    expect(downloads).toHaveLength(1);
    expect(downloads[0].name).toMatch(/^pingolin-notes-\d{4}-\d{2}-\d{2}\.json$/);
    const file = await written();
    expect(file).toMatchObject({
      client: 'web',
      isComplete: true,
      counts: { notes: 2, notebooks: 1, reminders: 2, notesWithAttachments: 0 },
      notebooks: [{ id: 'nb-1', name: 'School' }],
      labelColors: { art: '#ff0000' },
      editorModes: { n1: 'markdown' },
      // Who it is shared with, never the cached keys.
      notebookShares: { 'nb-1': [{ email: 'friend@example.test', permission: 'view' }] },
      // The dismissed one is counted, not written.
      reminders: [{ id: 'r1', itemId: 'n1', triggerAt: '2026-12-01T09:00:00Z', repeatRule: null }],
      attachments: [],
    });
    expect(file.notes.map((n: { id: string }) => n.id)).toEqual(['n1', 'n2']);
    expect(file.notes[1].checklistItems).toEqual([{ text: 'milk', checked: false }]);
    expect('boardState' in file.notes[0]).toBe(false);
    expect(file.incompleteReasons).toBeUndefined();
    expect(apiRequest).not.toHaveBeenCalled();
  });

  it('carries a board with its own state', async () => {
    await exportBackup(source({ notes: [note('b1', { noteType: 'board', body: '## To do', boardState: 'AQID' })] }), opts);
    const file = await written();
    expect(file.notes[0]).toMatchObject({ noteType: 'board', body: '## To do', boardState: 'AQID' });
  });

  it("carries the account's default editor mode when it has one, and reads it back", async () => {
    await exportBackup(source({ defaultEditorMode: 'hybrid' }), opts);
    const file = await written();
    expect(file.defaultEditorMode).toBe('hybrid');
    const { validateBackup } = await import('./backupFormat');
    const read = validateBackup(file);
    expect(read.ok && read.backup.defaultEditorMode).toBe('hybrid');
    expect(validateBackup({ ...file, defaultEditorMode: 'wysiwyg' }).ok && 'defaultEditorMode' in (validateBackup({ ...file, defaultEditorMode: 'wysiwyg' }) as { backup: object }).backup).toBe(false);

    downloads = [];
    await exportBackup(source({ defaultEditorMode: null }), opts);
    expect('defaultEditorMode' in (await written())).toBe(false);
  });

  it('says what it lacks: notes this browser could not open, and files it names but does not carry', async () => {
    apiRequest.mockResolvedValue({ success: true, data: [{ encrypted_meta: JSON.stringify({ filename: 'drawing.png' }), meta_nonce: 'm' }] });
    const progress = vi.fn();
    const result = await exportBackup(
      source({ notes: [note('n1', { hasAttachments: true })], undecryptableNoteIds: ['locked'] }),
      { ...opts, onProgress: progress },
    );
    expect(result).toEqual({ ok: true });
    const file = await written();
    expect(file.isComplete).toBe(false);
    expect(file.undecryptableNoteIds).toEqual(['locked']);
    expect(file.incompleteReasons).toHaveLength(2);
    expect(file.incompleteReasons[0]).toMatch(/^1 note\(s\) couldn't be opened in this browser/);
    expect(file.incompleteReasons[1]).toBe('1 note(s) have attachments. Backups list attachments but do not contain the files themselves.');
    expect(file.attachments).toEqual([{ noteId: 'n1', filenames: ['drawing.png'] }]);
    expect(apiRequest).toHaveBeenCalledWith('/api/v1/items/n1/attachments');
    expect(packBackupFiles).not.toHaveBeenCalled();
    expect(progress).toHaveBeenLastCalledWith('');
  });

  it('with files: they go in a .zip with the document, as far as one backup holds them', async () => {
    apiRequest.mockResolvedValue({ success: true, data: [{ encrypted_meta: JSON.stringify({ filename: 'drawing.png' }), meta_nonce: 'm' }] });
    const carried = { name: 'drawing.png', type: 'image/png', size: 3, path: 'files/n1/1' };
    packBackupFiles.mockImplementation(async (notes: unknown, o: { onProgress: (d: number, t: number) => void }) => {
      o.onProgress(1, 1);
      return {
        files: new Map([['n1', [carried]]]),
        entries: [{ path: 'files/n1/1', data: new Blob([new Uint8Array([1, 2, 3])]), crc: 0 }],
        tooBig: false, bytes: 3, unreadable: 0,
      };
    });
    const progress = vi.fn();
    const result = await exportBackup(source({ notes: [note('n1', { hasAttachments: true }), note('n2')] }), { ...opts, includeFiles: true, onProgress: progress });
    expect(result).toEqual({ ok: true });
    expect(packBackupFiles.mock.calls[0][0]).toEqual([{ id: 'n1', key: new Uint8Array(32).fill(3) }]);
    expect(progress).toHaveBeenCalledWith('Adding files: 1 of 1');
    expect(downloads[0].name).toMatch(/^pingolin-notes-\d{4}-\d{2}-\d{2}\.zip$/);
    // A zip: the local file header's magic number.
    expect([...new Uint8Array(await downloads[0].file.slice(0, 4).arrayBuffer())]).toEqual([0x50, 0x4b, 0x03, 0x04]);
  });
});

describe('when the file does not reach the user', () => {
  it('in the app: says why, so the dialog can stay open with it', async () => {
    inShell = true;
    shellSave.mockResolvedValueOnce('too-large');
    expect(await exportBackup(source(), opts)).toEqual({
      ok: false, error: 'This backup is too large to save from the app. Use the web app to export it.',
    });
    shellSave.mockResolvedValueOnce('failed');
    expect(await exportBackup(source(), opts)).toEqual({ ok: false, error: "Couldn't save the backup." });
    shellSave.mockResolvedValueOnce('saved');
    expect(await exportBackup(source(), opts)).toEqual({ ok: true });
    expect(shellSave.mock.calls[2][0]).toMatch(/^pingolin-notes-.*\.json$/);
    expect(shellSave.mock.calls[2][1]).toBe('application/json');
    expect(downloads).toHaveLength(0);
  });

  it('a failure on the way is one line, not a thrown error', async () => {
    vi.mocked(URL.createObjectURL).mockImplementation(() => { throw new Error('no'); });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await exportBackup(source(), opts)).toEqual({ ok: false, error: "Couldn't make the backup. Try again." });
  });
});
