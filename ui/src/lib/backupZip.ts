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
 * The .zip a backup with attachments is (lib/backupFiles.ts): the backup's
 * JSON and the files, each stored, not compressed (photos and videos already
 * are). Written as Blob parts, so a file's bytes are never copied into the
 * page's memory to build it, and read back the same way: the central
 * directory first, then each file sliced straight out of the zip.
 *
 * Plain zip (no ZIP64), so a backup stays under 4 GB and 65,535 files; the
 * export keeps well inside that (BACKUP_FILES_MAX_BYTES).
 */

const TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/** CRC-32 (the zip one), continuing from `crc` for a file read in pieces. */
export function crc32(bytes: Uint8Array, crc = 0): number {
  let c = crc ^ 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const SLICE = 4 * 1024 * 1024;

/** CRC-32 of a Blob, 4 MB at a time. */
export async function crc32Of(blob: Blob): Promise<number> {
  let crc = 0;
  for (let at = 0; at < blob.size; at += SLICE) {
    crc = crc32(new Uint8Array(await blob.slice(at, at + SLICE).arrayBuffer()), crc);
  }
  return crc;
}

/** Past this a plain zip cannot point at a file. */
const ZIP32_MAX = 0xffffffff;

function dosTime(d: Date): { time: number; date: number } {
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: (Math.max(0, d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

export class ZipWriter {
  private readonly parts: BlobPart[] = [];
  private readonly central: Uint8Array[] = [];
  private offset = 0;
  private count = 0;
  private readonly stamp: { time: number; date: number };

  constructor(when = new Date()) {
    this.stamp = dosTime(when);
  }

  /** Add a file, its bytes as they are (stored); `crc` is crc32Of(data). */
  add(name: string, data: Blob, crc: number): void {
    const nameBytes = new TextEncoder().encode(name);
    const size = data.size;
    if (this.count >= 0xffff || this.offset + 30 + nameBytes.length + size > ZIP32_MAX) {
      throw new Error('The backup is too large for one file.');
    }
    const local = new Uint8Array(30 + nameBytes.length);
    const l = new DataView(local.buffer);
    l.setUint32(0, 0x04034b50, true);
    l.setUint16(4, 20, true);
    l.setUint16(6, 0x0800, true); // names in UTF-8
    l.setUint16(8, 0, true); // stored
    l.setUint16(10, this.stamp.time, true);
    l.setUint16(12, this.stamp.date, true);
    l.setUint32(14, crc >>> 0, true);
    l.setUint32(18, size, true);
    l.setUint32(22, size, true);
    l.setUint16(26, nameBytes.length, true);
    l.setUint16(28, 0, true);
    local.set(nameBytes, 30);

    const cen = new Uint8Array(46 + nameBytes.length);
    const c = new DataView(cen.buffer);
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, 20, true);
    c.setUint16(6, 20, true);
    c.setUint16(8, 0x0800, true);
    c.setUint16(10, 0, true);
    c.setUint16(12, this.stamp.time, true);
    c.setUint16(14, this.stamp.date, true);
    c.setUint32(16, crc >>> 0, true);
    c.setUint32(20, size, true);
    c.setUint32(24, size, true);
    c.setUint16(28, nameBytes.length, true);
    c.setUint32(42, this.offset, true);
    cen.set(nameBytes, 46);

    this.parts.push(local as BlobPart, data);
    this.central.push(cen);
    this.offset += local.length + size;
    this.count++;
  }

  /** The zip. */
  finish(): Blob {
    const cdSize = this.central.reduce((n, c) => n + c.length, 0);
    if (this.offset + cdSize + 22 > ZIP32_MAX) throw new Error('The backup is too large for one file.');
    const end = new Uint8Array(22);
    const e = new DataView(end.buffer);
    e.setUint32(0, 0x06054b50, true);
    e.setUint16(8, this.count, true);
    e.setUint16(10, this.count, true);
    e.setUint32(12, cdSize, true);
    e.setUint32(16, this.offset, true);
    return new Blob([...this.parts, ...(this.central as BlobPart[]), end as BlobPart], { type: 'application/zip' });
  }
}

export interface ZipEntry {
  name: string;
  /** 0 stored, 8 deflated. */
  method: number;
  size: number;
  compressedSize: number;
  localOffset: number;
}

export interface OpenedZip {
  entries: Map<string, ZipEntry>;
  /** A stored entry's bytes, sliced out of the zip; null for a compressed or damaged one. */
  open(entry: ZipEntry): Promise<Blob | null>;
}

/** Whether a file starts as a zip does. */
export async function looksLikeZip(file: Blob): Promise<boolean> {
  if (file.size < 22) return false;
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  return head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04;
}

/** A zip's directory, read from its end; null when it is not a zip this can read. */
export async function readZip(file: Blob): Promise<OpenedZip | null> {
  const tailStart = Math.max(0, file.size - (22 + 0xffff));
  const tail = new Uint8Array(await file.slice(tailStart).arrayBuffer());
  const t = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (t.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const count = t.getUint16(eocd + 10, true);
  const cdSize = t.getUint32(eocd + 12, true);
  const cdOffset = t.getUint32(eocd + 16, true);
  if (cdOffset + cdSize > file.size) return null;
  const cd = new Uint8Array(await file.slice(cdOffset, cdOffset + cdSize).arrayBuffer());
  const v = new DataView(cd.buffer, cd.byteOffset, cd.byteLength);
  const entries = new Map<string, ZipEntry>();
  const decoder = new TextDecoder();
  let p = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > cd.length || v.getUint32(p, true) !== 0x02014b50) return null;
    const nameLength = v.getUint16(p + 28, true);
    const extraLength = v.getUint16(p + 30, true);
    const commentLength = v.getUint16(p + 32, true);
    const name = decoder.decode(cd.subarray(p + 46, p + 46 + nameLength));
    entries.set(name, {
      name,
      method: v.getUint16(p + 10, true),
      compressedSize: v.getUint32(p + 20, true),
      size: v.getUint32(p + 24, true),
      localOffset: v.getUint32(p + 42, true),
    });
    p += 46 + nameLength + extraLength + commentLength;
  }
  return {
    entries,
    async open(entry: ZipEntry) {
      if (entry.method !== 0 || entry.size !== entry.compressedSize) return null;
      if (entry.localOffset + 30 > file.size) return null;
      const h = new DataView(await file.slice(entry.localOffset, entry.localOffset + 30).arrayBuffer());
      if (h.getUint32(0, true) !== 0x04034b50) return null;
      const start = entry.localOffset + 30 + h.getUint16(26, true) + h.getUint16(28, true);
      if (start + entry.size > file.size) return null;
      return file.slice(start, start + entry.size);
    },
  };
}
