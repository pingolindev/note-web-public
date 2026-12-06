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
import { crc32 as zlibCrc32 } from 'zlib';
import { describe, expect, it } from 'vitest';
import { ZipWriter, crc32, crc32Of, looksLikeZip, readZip } from './backupZip';

/** The backup's .zip (lib/backupZip.ts): written as Blob parts, read by slicing. */

const bytesOf = (n: number, seed = 3) => {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = (i * 7 + seed) & 0xff;
  return out;
};
const blob = (b: Uint8Array) => new Blob([b as BlobPart]);

describe('CRC-32', () => {
  it('is the zip one, and continues across pieces', async () => {
    const b = bytesOf(10_000);
    expect(crc32(b)).toBe(zlibCrc32(Buffer.from(b)) >>> 0);
    expect(crc32(b.subarray(5000), crc32(b.subarray(0, 5000)))).toBe(crc32(b));
    expect(await crc32Of(blob(bytesOf(9 * 1024 * 1024)))).toBe(zlibCrc32(Buffer.from(bytesOf(9 * 1024 * 1024))) >>> 0);
    expect(crc32(new Uint8Array(0))).toBe(0);
  });
});

describe('the zip', () => {
  it('another zip tool reads what it writes', async () => {
    const json = new TextEncoder().encode('{"format":"pingolin-note-backup"}');
    const photo = bytesOf(70_000);
    const w = new ZipWriter(new Date(2026, 10, 27, 10, 30, 0));
    w.add('backup.json', blob(json), crc32(json));
    w.add('files/n1/0-Trip photo.jpg', blob(photo), crc32(photo));
    w.add('files/n1/1-empty.txt', blob(new Uint8Array(0)), 0);
    const zip = w.finish();
    expect(zip.type).toBe('application/zip');
    const other = await JSZip.loadAsync(await zip.arrayBuffer(), { checkCRC32: true });
    expect(Object.keys(other.files).sort()).toEqual(['backup.json', 'files/n1/0-Trip photo.jpg', 'files/n1/1-empty.txt']);
    expect(await other.file('backup.json')!.async('string')).toBe('{"format":"pingolin-note-backup"}');
    expect(new Uint8Array(await other.file('files/n1/0-Trip photo.jpg')!.async('uint8array'))).toEqual(photo);
  });

  it('reads back what it wrote, each file sliced out whole', async () => {
    const a = bytesOf(1234);
    const b = bytesOf(5, 9);
    const w = new ZipWriter();
    w.add('backup.json', blob(a), crc32(a));
    w.add('files/x/ü.pdf', blob(b), crc32(b));
    const zip = w.finish();
    expect(await looksLikeZip(zip)).toBe(true);
    const opened = (await readZip(zip))!;
    expect([...opened.entries.keys()]).toEqual(['backup.json', 'files/x/ü.pdf']);
    expect(new Uint8Array(await (await opened.open(opened.entries.get('backup.json')!))!.arrayBuffer())).toEqual(a);
    expect(new Uint8Array(await (await opened.open(opened.entries.get('files/x/ü.pdf')!))!.arrayBuffer())).toEqual(b);
  });

  it('reads a stored zip another tool wrote, and will not open a compressed entry itself', async () => {
    const other = new JSZip();
    other.file('backup.json', '{"a":1}', { compression: 'STORE' });
    other.file('big.txt', 'x'.repeat(5000), { compression: 'DEFLATE' });
    const zip = new Blob([(await other.generateAsync({ type: 'uint8array' })) as BlobPart]);
    const opened = (await readZip(zip))!;
    expect(await (await opened.open(opened.entries.get('backup.json')!))!.text()).toBe('{"a":1}');
    expect(await opened.open(opened.entries.get('big.txt')!)).toBeNull();
  });

  it('is not fooled by a file that is not a zip', async () => {
    expect(await looksLikeZip(new Blob(['{"format":"pingolin-note-backup"}']))).toBe(false);
    expect(await readZip(new Blob(['not a zip at all, just some text that is long enough']))).toBeNull();
  });
});
