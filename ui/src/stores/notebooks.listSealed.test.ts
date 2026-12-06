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

import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * The notebook list for the post-quantum vault move (lib/vaultRekey).
 * The list is sealed straight under the vault key, so moving it
 * to vault key v2 is one write of the list as held, through the
 * store's own write (merge, conflicts, holds). The store reports
 * the sealed form it last read or wrote, which the pass asks the
 * vault version of, and leaves alone a list from before a password
 * reset: the reset path writes those.
 *
 * Harness: the after-reset test's (notebooks.afterReset.test.ts).
 */

vi.mock('../lib/crypto', () => ({
  isCryptoReady: () => true,
  encryptNote: (p: string) => ({ ciphertext: `cur:${p}`, nonce: 'n' }),
  decryptNote: (d: { ciphertext: string }) => {
    if (!d.ciphertext.startsWith('cur:')) throw new Error('wrong key');
    return d.ciphertext.slice(4);
  },
  decryptNoteWithRecoveredVault: (d: { ciphertext: string }) => d.ciphertext.startsWith('old:') ? d.ciphertext.slice(4) : null,
  vaultKeyThatOpens: (key: string) => key.startsWith('cur') ? 'current' : key.startsWith('old') ? 'recovered' : null,
  unwrapContentKeyWithVault: (key: string) => (key.startsWith('cur') || key.startsWith('old')) ? new Uint8Array(32).fill(7) : null,
  generateContentKey: () => new Uint8Array(32).fill(7),
  wrapContentKeyWithVault: () => ({ wrappedKey: 'cur-new', nonce: 'cur-new-n' }),
  encryptWithContentKey: (p: string) => ({ ciphertext: `ck:${p}`, nonce: 'n' }),
  decryptWithContentKey: (d: { ciphertext: string }) => d.ciphertext.startsWith('ck:') ? d.ciphertext.slice(3) : null,
}));

const ME = '11111111-1111-4111-8111-111111111111';
const SOMEONE = '22222222-2222-4222-8222-222222222222';
const META = 'aaaaaaaa-0000-4000-8000-00000000000a';
const nb = (n: number) => `bbbbbbbb-0000-4000-8000-00000000000${n}`;

interface Row {
  id: string; item_type: number; version: number; deleted: boolean; user_id: string;
  encrypted_content: string; content_nonce: string;
  wrapped_content_key: string | null; wrapped_content_key_nonce: string | null;
}
let server: Map<string, Row>;
let shares: Record<string, { id: string; recipient_email: string; permission: string; has_wrap?: boolean }[]>;
let metaPutFails = false;
type Call = { url: string; method: string; body?: any };
const calls: Call[] = [];

const apiRequest = vi.fn(async (url: string, opts?: { method?: string; body?: any }) => {
  const method = opts?.method ?? 'GET';
  calls.push({ url, method, body: opts?.body });
  const id = /^\/api\/v1\/items\/([0-9a-f-]{36})$/.exec(url)?.[1];
  const sharesOf = /^\/api\/v1\/items\/([0-9a-f-]{36})\/shares$/.exec(url)?.[1];
  if (sharesOf) return { success: true, data: shares[sharesOf] ?? [] };
  if (url.startsWith('/api/v1/sync/pull')) {
    return { success: true, data: { items: [...server.values()], cursor: null, cursor_id: null, has_more: false } };
  }
  if (url === '/api/v1/items' && method === 'POST') {
    const live = [...server.values()].some(r => r.item_type === 10 && !r.deleted);
    if (opts!.body.item_type === 10 && live) return { success: false, status: 409, error: 'exists' };
    const row: Row = {
      id: opts!.body.item_type === 10 ? META : opts!.body.id, item_type: opts!.body.item_type, version: 1, deleted: false, user_id: ME,
      encrypted_content: opts!.body.encrypted_content, content_nonce: opts!.body.content_nonce,
      wrapped_content_key: null, wrapped_content_key_nonce: null,
    };
    server.set(row.id, row);
    return { success: true, data: { id: row.id, version: 1 } };
  }
  if (id && method === 'GET') {
    const row = server.get(id);
    return row ? { success: true, data: row } : { success: false, status: 404 };
  }
  if (id && method === 'PUT') {
    const row = server.get(id);
    if (!row) return { success: false, status: 404 };
    if (row.item_type === 10 && metaPutFails) return { success: false, status: 503 };
    const b = opts!.body;
    if (b.expected_version !== row.version) return { success: false, status: 409 };
    // The server's rule: a plain write never replaces a wrap there is.
    if (row.wrapped_content_key && b.wrapped_content_key && b.wrapped_content_key !== row.wrapped_content_key) {
      return { success: false, status: 409 };
    }
    row.encrypted_content = b.encrypted_content;
    row.content_nonce = b.content_nonce;
    if (b.wrapped_content_key) {
      row.wrapped_content_key = b.wrapped_content_key;
      row.wrapped_content_key_nonce = b.wrapped_content_key_nonce;
    }
    row.version++;
    return { success: true, data: { version: row.version } };
  }
  return { success: false, status: 404 };
});
vi.mock('../lib/apiClient', () => ({ apiRequest: (url: string, opts?: { method?: string; body?: unknown }) => apiRequest(url, opts as never) }));

let notebooksStore: typeof import('./notebooks').notebooksStore;

function put(row: Partial<Row> & { id: string; item_type: number }) {
  server.set(row.id, {
    version: 1, deleted: false, user_id: ME, encrypted_content: '', content_nonce: 'n',
    wrapped_content_key: null, wrapped_content_key_nonce: null, ...row,
  } as Row);
}
const syncAll = () => notebooksStore.loadFromSyncedItems([...server.values()]);
const metaWrites = () => calls.filter(c => (c.method === 'PUT' && c.url === `/api/v1/items/${META}`)
  || (c.method === 'POST' && c.url === '/api/v1/items' && c.body?.item_type === 10));
/** The list on the server now, opened as this identity opens it. */
const listNow = () => {
  const row = server.get(META)!;
  expect(row.encrypted_content.startsWith('cur:')).toBe(true);
  return JSON.parse(row.encrypted_content.slice(4));
};
const names = () => notebooksStore.notebooks().map(n => n.name);

beforeEach(async () => {
  vi.clearAllMocks();
  vi.resetModules();
  server = new Map();
  shares = {};
  metaPutFails = false;
  calls.length = 0;
  ({ notebooksStore } = await import('./notebooks'));
});

describe('the notebook list for the vault v2 re-key (lib/vaultRekey)', () => {
  const LIST = { notebooks: [{ id: nb(1), name: 'Kept' }], labelColors: { work: '#f00' }, editorModes: {} };

  it('reports the sealed form as read, and as written after a whole rewrite of the same list', async () => {
    put({ id: META, item_type: 10, version: 3, encrypted_content: `cur:${JSON.stringify(LIST)}`, content_nonce: 'n3' });
    syncAll();
    expect(notebooksStore.listSealedOnServer()).toEqual({ ciphertext: `cur:${JSON.stringify(LIST)}`, nonce: 'n3' });
    notebooksStore.markPulled();

    expect(await notebooksStore.rewriteListWhole()).toBe(true);
    expect(server.get(META)!.version).toBe(4);
    const list = listNow();
    expect(list.notebooks).toEqual(LIST.notebooks);
    expect(list.labelColors).toEqual(LIST.labelColors);
    expect(notebooksStore.listSealedOnServer()).toEqual({
      ciphertext: server.get(META)!.encrypted_content, nonce: server.get(META)!.content_nonce,
    });
  });

  it('a write that does not land is no', async () => {
    put({ id: META, item_type: 10, version: 3, encrypted_content: `cur:${JSON.stringify(LIST)}` });
    syncAll();
    notebooksStore.markPulled();
    metaPutFails = true;
    expect(await notebooksStore.rewriteListWhole()).toBe(false);
  });

  it('a locked list, or one opened only with a recovered key, is the reset path\'s: nothing is reported or written', async () => {
    put({ id: META, item_type: 10, version: 3, encrypted_content: 'stranger:{}' });
    syncAll();
    expect(notebooksStore.listSealedOnServer()).toBeNull();
    notebooksStore.markPulled();
    expect(await notebooksStore.rewriteListWhole()).toBe(false);

    server.clear();
    vi.resetModules();
    ({ notebooksStore } = await import('./notebooks'));
    put({ id: META, item_type: 10, version: 3, encrypted_content: `old:${JSON.stringify(LIST)}` });
    syncAll();
    expect(notebooksStore.listSealedOnServer()).toBeNull();
    notebooksStore.markPulled();
    expect(await notebooksStore.rewriteListWhole()).toBe(false);
    expect(metaWrites()).toEqual([]);
  });
});
