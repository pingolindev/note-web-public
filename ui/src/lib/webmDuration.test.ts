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
import { describe, expect, it } from 'vitest';
import { withWebmDuration } from './webmDuration';

const b = (...parts: (number[] | Uint8Array)[]) => new Uint8Array(parts.flatMap(p => [...p]));
const UNKNOWN = [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff];
const EBML_HEAD = [0x1a, 0x45, 0xdf, 0xa3, 0x84, 0x42, 0x86, 0x81, 0x01];
const SEGMENT_ID = [0x18, 0x53, 0x80, 0x67];
const SCALE = [0x2a, 0xd7, 0xb1, 0x83, 0x0f, 0x42, 0x40]; // 1,000,000 ns
const MUXER = [0x4d, 0x80, 0x82, 0x61, 0x62];
const TRACKS = [0x16, 0x54, 0xae, 0x6b, 0x81, 0x00];
const CLUSTER = [0x1f, 0x43, 0xb6, 0x75, ...UNKNOWN, 0xe7, 0x81, 0x00, 0xa3, 0x83, 0x81, 0x00, 0x00];
const info = (...children: number[][]) => {
  const body = children.flat();
  return [0x15, 0x49, 0xa9, 0x66, 0x80 | body.length, ...body];
};
/** A recorder's file: an unknown-size Segment, Info, Tracks, a Cluster. */
const recorded = (infoBytes: number[], segmentSize: number[] = UNKNOWN) =>
  b(EBML_HEAD, SEGMENT_ID, segmentSize, infoBytes, TRACKS, CLUSTER);

/** Info's Duration, as a float, from a patched file. */
function durationIn(file: Uint8Array): number | null {
  for (let i = 0; i + 11 <= file.length; i++) {
    if (file[i] === 0x44 && file[i + 1] === 0x89 && file[i + 2] === 0x88) {
      return new DataView(file.buffer, file.byteOffset + i + 3, 8).getFloat64(0);
    }
  }
  return null;
}

describe('withWebmDuration', () => {
  it("adds the length to a recorder's Info, and leaves everything else as it was", () => {
    const file = recorded(info(SCALE, MUXER));
    const out = withWebmDuration(file, 3201)!;
    expect(out).not.toBeNull();
    expect(durationIn(out)).toBe(3201);
    expect(out.length).toBe(file.length + 11);
    // The same tail: Tracks and the Cluster, byte for byte.
    const tail = b(TRACKS, CLUSTER);
    expect([...out.subarray(out.length - tail.length)]).toEqual([...tail]);
    // Info's size grew by the 11 bytes of the Duration.
    const infoAt = EBML_HEAD.length + SEGMENT_ID.length + UNKNOWN.length;
    expect(out[infoAt + 4]).toBe(0x80 | (info(SCALE, MUXER).length - 5 + 11));
  });

  it("uses Info's timecode scale", () => {
    const microseconds = [0x2a, 0xd7, 0xb1, 0x82, 0x03, 0xe8]; // 1,000 ns
    expect(durationIn(withWebmDuration(recorded(info(microseconds, MUXER)), 2000)!)).toBe(2_000_000);
  });

  it('rewrites a Duration already there, in place: nothing else moves', () => {
    const zero = [0x44, 0x89, 0x84, 0x00, 0x00, 0x00, 0x00];
    const file = recorded(info(SCALE, zero, MUXER));
    const out = withWebmDuration(file, 5000)!;
    expect(out.length).toBe(file.length);
    const at = file.indexOf(0x89) + 2;
    expect(new DataView(out.buffer, out.byteOffset + at, 4).getFloat32(0)).toBe(5000);
    expect([...out.subarray(at + 4)]).toEqual([...file.subarray(at + 4)]);
  });

  it("gives Firefox's recording its length (Firefox 146's own header: an empty SeekHead, Duration 0)", () => {
    const hex = '1a 45 df a3 01 00 00 00 00 00 00 1f 42 86 81 01 42 f7 81 01 42 f2 81 04 42 f3 81 08 42 82 84 77 65 62 6d 42 87 81 02 42 85 81 02 18 53 80 67 01 ff ff ff ff ff ff ff 11 4d 9b 74 01 00 00 00 00 00 00 00 15 49 a9 66 01 00 00 00 00 00 00 49 2a d7 b1 83 0f 42 40 44 89 88 00 00 00 00 00 00 00 00 4d 80 98 51 54 6d 75 78 69 6e 67 41 70 70 4c 69 62 57 65 62 4d 2d 30 2e 30 2e 31 57 41 99 51 54 77 72 69 74 69 6e 67 41 70 70 4c 69 62 57 65 62 4d 2d 30 2e 30 2e 31 16 54 ae 6b 01 00 00 00 00 00 00 60';
    const file = new Uint8Array(hex.split(' ').map(h => parseInt(h, 16)));
    const out = withWebmDuration(file, 3201)!;
    expect(out).not.toBeNull();
    expect(out.length).toBe(file.length);
    expect(durationIn(out)).toBe(3201);
  });

  it('adds none after a SeekHead with entries (their offsets would move)', () => {
    const seekHead = [0x11, 0x4d, 0x9b, 0x74, 0x84, 0x4d, 0xbb, 0x81, 0x00];
    expect(withWebmDuration(b(EBML_HEAD, SEGMENT_ID, UNKNOWN, seekHead, info(SCALE, MUXER), TRACKS, CLUSTER), 1000)).toBeNull();
  });

  it('grows a known-size Segment with its Info', () => {
    const body = info(SCALE, MUXER).length + TRACKS.length + CLUSTER.length;
    const known = [0x01, 0, 0, 0, 0, 0, 0, body];
    const out = withWebmDuration(recorded(info(SCALE, MUXER), known), 1000)!;
    const sizeAt = EBML_HEAD.length + SEGMENT_ID.length;
    expect(out[sizeAt + 7]).toBe(body + 11);
  });

  it('leaves alone what it does not fully understand', () => {
    expect(withWebmDuration(b(EBML_HEAD, SEGMENT_ID, UNKNOWN, CLUSTER), 1000)).toBeNull();
    expect(withWebmDuration(new Uint8Array([0x00, 0x00, 0x00, 0x18]), 1000)).toBeNull(); // an MP4
    expect(withWebmDuration(recorded(info(SCALE, MUXER)).subarray(0, 20), 1000)).toBeNull(); // cut short
    expect(withWebmDuration(recorded(info(SCALE, MUXER)), 0)).toBeNull();
  });
});
