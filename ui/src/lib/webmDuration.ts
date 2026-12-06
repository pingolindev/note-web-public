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
 * Give a recorded WebM file its length.
 *
 * MediaRecorder writes WebM as a live stream: the header's Info element has no
 * Duration, or (Firefox) one of 0, so a player shows no total time (its
 * `duration` is Infinity) and seeking stumbles. Once the recording stops its
 * length is known, and this writes it in.
 *
 * A Duration already there is rewritten in place: same bytes, same sizes, so
 * nothing else moves. One that is missing is added to Info, which moves what
 * follows: only done when no SeekHead points past it (Firefox writes an empty
 * one). Anything not parsed cleanly is left as it is: the recording keeps
 * playing, only without its length. Returns null then.
 */

const EBML = 0x1a45dfa3;
const SEGMENT = 0x18538067;
const SEEK_HEAD = 0x114d9b74;
const INFO = 0x1549a966;
const CLUSTER = 0x1f43b675;
const TIMECODE_SCALE = 0x2ad7b1;
const DURATION = 0x4489;

interface Vint { value: number; length: number; unknown: boolean }

/** An element id: its bytes as a number, length from the leading zeros. */
function readId(b: Uint8Array, at: number): Vint | null {
  const first = b[at];
  if (first === undefined) return null;
  const length = first >= 0x80 ? 1 : first >= 0x40 ? 2 : first >= 0x20 ? 3 : first >= 0x10 ? 4 : 0;
  if (!length || at + length > b.length) return null;
  let value = 0;
  for (let i = 0; i < length; i++) value = value * 256 + b[at + i];
  return { value, length, unknown: false };
}

/** A size: the marker bit dropped; all ones is "unknown" (a live stream). */
function readSize(b: Uint8Array, at: number): Vint | null {
  const first = b[at];
  if (first === undefined || first === 0) return null;
  let length = 1;
  while (!(first & (0x80 >> (length - 1)))) length++;
  if (at + length > b.length) return null;
  let value = first & (0xff >> length);
  let ones = value === (0xff >> length);
  for (let i = 1; i < length; i++) {
    value = value * 256 + b[at + i];
    ones &&= b[at + i] === 0xff;
  }
  return { value, length, unknown: ones };
}

/** `value` as a size of exactly `length` bytes. */
function writeSize(value: number, length: number): Uint8Array | null {
  if (value >= 2 ** (7 * length) - 1) return null;
  const out = new Uint8Array(length);
  let v = value;
  for (let i = length - 1; i >= 0; i--) {
    out[i] = v % 256;
    v = Math.floor(v / 256);
  }
  out[0] |= 0x80 >> (length - 1);
  return out;
}

function float64(value: number): Uint8Array {
  const out = new Uint8Array(8);
  new DataView(out.buffer).setFloat64(0, value);
  return out;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/** The file with its Duration set to `durationMs`, or null to keep it as it is. */
export function withWebmDuration(file: Uint8Array, durationMs: number): Uint8Array | null {
  if (!(durationMs > 0)) return null;
  // The EBML header, then the Segment.
  const head = readId(file, 0);
  if (!head || head.value !== EBML) return null;
  const headSize = readSize(file, head.length);
  if (!headSize || headSize.unknown) return null;
  let at = head.length + headSize.length + headSize.value;
  const seg = readId(file, at);
  if (!seg || seg.value !== SEGMENT) return null;
  const segSize = readSize(file, at + seg.length);
  if (!segSize) return null;
  const segSizeAt = at + seg.length;
  at = segSizeAt + segSize.length;

  // The Segment's children up to Info. A SeekHead with entries would point
  // past an Info that grows.
  let seeks = false;
  for (;;) {
    const id = readId(file, at);
    if (!id || id.value === CLUSTER) return null;
    const size = readSize(file, at + id.length);
    if (!size || size.unknown) return null;
    const body = at + id.length + size.length;
    const end = body + size.value;
    if (end > file.length) return null;
    if (id.value === SEEK_HEAD && size.value > 0) seeks = true;
    if (id.value !== INFO) { at = end; continue; }

    // Info: its scale, and a Duration there already or not.
    let scale = 1_000_000;
    let durationAt = -1;
    let durationSize = 0;
    const kept: Uint8Array[] = [];
    for (let c = body; c < end;) {
      const cid = readId(file, c);
      const csize = cid && readSize(file, c + cid.length);
      if (!cid || !csize || csize.unknown) return null;
      const cbody = c + cid.length + csize.length;
      const cend = cbody + csize.value;
      if (cend > end) return null;
      if (cid.value === TIMECODE_SCALE) {
        let v = 0;
        for (let i = cbody; i < cend; i++) v = v * 256 + file[i];
        if (v > 0) scale = v;
      }
      if (cid.value === DURATION) { durationAt = cbody; durationSize = csize.value; }
      else kept.push(file.subarray(c, cend));
      c = cend;
    }
    const length = (durationMs * 1_000_000) / scale;

    // Rewritten in place: nothing moves.
    if (durationAt >= 0 && (durationSize === 8 || durationSize === 4)) {
      const out = file.slice();
      const view = new DataView(out.buffer, out.byteOffset + durationAt, durationSize);
      if (durationSize === 8) view.setFloat64(0, length);
      else view.setFloat32(0, length);
      return out;
    }
    if (seeks) return null;
    const duration = concat([new Uint8Array([0x44, 0x89, 0x88]), float64(length)]);
    const children = concat([...kept, duration]);
    const infoSize = writeSize(children.length, size.length) ?? writeSize(children.length, 8);
    if (!infoSize) return null;
    const info = concat([file.subarray(at, at + id.length), infoSize, children]);
    const grow = info.length - (end - at);

    // A known-size Segment grows with its Info; an unknown one needs nothing.
    let segHead = file.subarray(segSizeAt, segSizeAt + segSize.length);
    if (!segSize.unknown) {
      const bigger = writeSize(segSize.value + grow, segSize.length);
      if (!bigger) return null;
      segHead = bigger;
    }
    return concat([file.subarray(0, segSizeAt), segHead, file.subarray(segSizeAt + segSize.length, at), info, file.subarray(end)]);
  }
}
