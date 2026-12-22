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
import { matchLines, mergeNotes, mergeText } from './noteMerge';
import type { NoteItem } from '../stores/notes';

/**
 * Two edits of one note put together: what an edit refused by a newer version
 * (an offline edit replayed, or a window that had not seen the other save)
 * goes again with, instead of a conflict copy or, worse, nothing at all.
 */

const lines = (...l: string[]) => l.join('\n');

describe('mergeText', () => {
  it('takes each side\'s lines where only that side changed them', () => {
    expect(mergeText(lines('a', 'b', 'c'), lines('a', 'B', 'c'), lines('a', 'b', 'C'))).toBe(lines('a', 'B', 'C'));
  });

  it('one side unchanged: the other side\'s text', () => {
    expect(mergeText('x', 'x', 'y')).toBe('y');
    expect(mergeText('x', 'y', 'x')).toBe('y');
    expect(mergeText('x', 'y', 'y')).toBe('y');
  });

  it('both changed the same line differently: a clash', () => {
    expect(mergeText(lines('a', 'b', 'c'), lines('a', 'one', 'c'), lines('a', 'two', 'c'))).toBeNull();
  });

  it('a line taken out on one side, another changed on the other', () => {
    expect(mergeText(lines('a', 'b', 'c', 'd'), lines('a', 'c', 'd'), lines('a', 'b', 'c', 'D'))).toBe(lines('a', 'c', 'D'));
  });

  it('one side takes out a line the other changed: a clash', () => {
    expect(mergeText(lines('a', 'b', 'c'), lines('a', 'c'), lines('a', 'B', 'c'))).toBeNull();
  });

  it('both add lines at the same place: the server\'s first, then ours', () => {
    expect(mergeText(lines('milk'), lines('milk', 'eggs'), lines('milk', 'jam'))).toBe(lines('milk', 'jam', 'eggs'));
  });

  it('both write into an empty note: a clash', () => {
    expect(mergeText('', 'mine', 'theirs')).toBeNull();
  });

  it('a long note with small changes at both ends merges quickly', () => {
    const base = Array.from({ length: 20000 }, (_, i) => `line ${i}`);
    const local = ['new first', ...base.slice(1)];
    const server = [...base.slice(0, -1), 'new last'];
    const started = Date.now();
    const merged = mergeText(base.join('\n'), local.join('\n'), server.join('\n'));
    expect(Date.now() - started).toBeLessThan(1500);
    expect(merged).toBe(['new first', ...base.slice(1, -1), 'new last'].join('\n'));
  });

  it('two long texts too far apart are not compared: a clash, never a guess', () => {
    const base = Array.from({ length: 4000 }, (_, i) => `base ${i}`).join('\n');
    const local = Array.from({ length: 4000 }, (_, i) => `local ${i}`).join('\n');
    const server = Array.from({ length: 4000 }, (_, i) => `server ${i}`).join('\n');
    expect(mergeText(base, local, server)).toBeNull();
  });
});

/** A plain dynamic-programming LCS length, to check matchLines against. */
function lcsLength(a: number[], b: number[]): number {
  const t = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) t[i][j] = a[i] === b[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
  }
  return t[0][0];
}

/** A small deterministic random source. */
function random(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

describe('matchLines', () => {
  it('finds a longest common subsequence: increasing, equal lines, as long as a full table finds', () => {
    const r = random(7);
    for (let round = 0; round < 400; round++) {
      const a = Array.from({ length: Math.floor(r() * 14) }, () => Math.floor(r() * 4));
      const b = Array.from({ length: Math.floor(r() * 14) }, () => Math.floor(r() * 4));
      const m = matchLines(a, b)!;
      let last = -1;
      let count = 0;
      m.forEach((j, i) => {
        if (j < 0) return;
        expect(j).toBeGreaterThan(last);
        expect(b[j]).toBe(a[i]);
        last = j;
        count++;
      });
      expect(count, JSON.stringify({ a, b })).toBe(lcsLength(a, b));
    }
  });
});

describe('mergeText, at random', () => {
  it('edits on two parts of a note, apart, come out as both made them', () => {
    const r = random(11);
    for (let round = 0; round < 300; round++) {
      // Lines that are all different, so where each edit goes is plain.
      const n = 4 + Math.floor(r() * 30);
      const base = Array.from({ length: n }, (_, i) => `b${round}-${i}`);
      const cut = 1 + Math.floor(r() * (n - 2));
      const edit = (part: string[], tag: string) => {
        const out: string[] = [];
        part.forEach((line, i) => {
          const roll = r();
          if (roll < 0.15) return;                              // taken out
          if (roll < 0.3) { out.push(`${tag}${i}`); return; }   // changed
          out.push(line);
          if (roll > 0.85) out.push(`${tag}+${i}`);              // one put in after it
        });
        return out;
      };
      // Our edit in the lines before the cut, theirs after it; the line at the cut stays.
      const ours = edit(base.slice(0, cut), 'L');
      const theirs = edit(base.slice(cut + 1), 'S');
      const local = [...ours, base[cut], ...base.slice(cut + 1)];
      const server = [...base.slice(0, cut), base[cut], ...theirs];
      expect(mergeText(base.join('\n'), local.join('\n'), server.join('\n')), `round ${round}`)
        .toBe([...ours, base[cut], ...theirs].join('\n'));
    }
  });

  it('and with no line between the two parts: neighbouring lines changed on each side', () => {
    const r = random(23);
    for (let round = 0; round < 300; round++) {
      const n = 4 + Math.floor(r() * 30);
      const base = Array.from({ length: n }, (_, i) => `b${round}-${i}`);
      const cut = 1 + Math.floor(r() * (n - 2));
      const edit = (part: string[], tag: string) => part.flatMap((line, i) => {
        const roll = r();
        if (roll < 0.15) return [];
        if (roll < 0.3) return [`${tag}${i}`];
        return roll > 0.85 ? [line, `${tag}+${i}`] : [line];
      });
      const ours = edit(base.slice(0, cut), 'L');
      const theirs = edit(base.slice(cut), 'S');
      const merged = mergeText(base.join('\n'), [...ours, ...base.slice(cut)].join('\n'), [...base.slice(0, cut), ...theirs].join('\n'));
      expect(merged, `round ${round}`).toBe([...ours, ...theirs].join('\n'));
    }
  });
});

describe('mergeNotes', () => {
  const note = (over: Partial<NoteItem> = {}): Partial<NoteItem> => ({
    title: 'Plan', body: lines('one', 'two', 'three'), noteType: 'text', labels: ['home'], color: null,
    notebookId: null, isPinned: false, isArchived: false, sortOrder: 4, editMode: 'rich', hasAttachments: false, ...over,
  });

  it('a renamed note and new words elsewhere: both', () => {
    const merged = mergeNotes(note(), note({ title: 'Plans' }), note({ body: lines('one', 'two', 'three', 'four') }));
    expect(merged).toMatchObject({ title: 'Plans', body: lines('one', 'two', 'three', 'four') });
  });

  it('the words of both, a pin from one, a label from the other', () => {
    const merged = mergeNotes(note(),
      note({ body: lines('ONE', 'two', 'three'), isPinned: true }),
      note({ body: lines('one', 'two', 'THREE'), labels: ['home', 'work'] }));
    expect(merged).toMatchObject({ body: lines('ONE', 'two', 'THREE'), isPinned: true, labels: ['home', 'work'] });
  });

  it('both renamed it differently, or wrote the same line differently: a clash', () => {
    expect(mergeNotes(note(), note({ title: 'A' }), note({ title: 'B' }))).toBeNull();
    expect(mergeNotes(note(), note({ body: lines('one', 'x', 'three') }), note({ body: lines('one', 'y', 'three') }))).toBeNull();
  });

  it('a checklist goes by its items', () => {
    const items = [{ id: 'm', text: 'milk', checked: false }, { id: 'e', text: 'eggs', checked: false }];
    const list = (over: Partial<NoteItem>) => note({ noteType: 'checklist', body: '', checklistItems: items, ...over });
    const merged = mergeNotes(list({}),
      list({ checklistItems: [items[1], { ...items[0], checked: true }] }),
      list({ checklistItems: [...items, { id: 'j', text: 'jam', checked: false }] }))!;
    expect(merged.checklistItems!.map(i => `${i.text}${i.checked ? '✓' : ''}`)).toEqual(['eggs', 'milk✓', 'jam']);
    expect(merged.body).toBe('- [ ] eggs\n- [x] milk\n- [ ] jam');
  });

  it('only what the edit carries comes back', () => {
    const merged = mergeNotes(note(), { title: 'Plans' }, note({ body: 'theirs' }))!;
    expect(merged).toEqual({ title: 'Plans' });
  });

  it('a position moved on both: the server\'s', () => {
    expect(mergeNotes(note(), note({ sortOrder: 1 }), note({ sortOrder: 9 }))!.sortOrder).toBe(9);
  });

  it('never a board: its own path merges it', () => {
    expect(mergeNotes(note({ noteType: 'board', boardState: 's' }), note({ noteType: 'board', boardState: 's2' }), note({ noteType: 'board', boardState: 's3' })))
      .toBeNull();
  });
});
