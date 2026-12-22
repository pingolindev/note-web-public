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

import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { bindTextField, moveIndex } from './textBinding';

describe('moveIndex', () => {
  it('follows inserts and deletes before the caret, and ignores those after it', () => {
    // "abcdef", caret between c and d (3).
    expect(moveIndex([{ retain: 1 }, { insert: 'XY' }], 3)).toBe(5);
    expect(moveIndex([{ retain: 3 }, { insert: 'Z' }], 3)).toBe(3);
    expect(moveIndex([{ retain: 1 }, { delete: 1 }], 3)).toBe(2);
    expect(moveIndex([{ retain: 2 }, { delete: 3 }], 3)).toBe(2);
    expect(moveIndex([{ retain: 4 }, { delete: 1 }], 3)).toBe(3);
    expect(moveIndex([{ insert: 'start ' }, { retain: 6 }, { insert: '!' }], 3)).toBe(9);
  });
});

/** Just enough of a text field for the binding: a value, a selection and events. */
class FakeField {
  value = '';
  selectionStart: number | null = 0;
  selectionEnd: number | null = 0;
  private handlers = new Map<string, Array<() => void>>();
  addEventListener(type: string, fn: () => void) { this.handlers.set(type, [...(this.handlers.get(type) ?? []), fn]); }
  removeEventListener(type: string, fn: () => void) { this.handlers.set(type, (this.handlers.get(type) ?? []).filter(f => f !== fn)); }
  setSelectionRange(a: number, b: number) { this.selectionStart = a; this.selectionEnd = b; }
  fire(type: string) { for (const fn of this.handlers.get(type) ?? []) fn(); }
  /** Type `s` at the caret, as a keyboard would. */
  type(s: string) {
    const at = this.selectionStart ?? this.value.length;
    this.value = this.value.slice(0, at) + s + this.value.slice(this.selectionEnd ?? at);
    this.setSelectionRange(at + s.length, at + s.length);
    this.fire('input');
  }
}

const g = globalThis as { document?: { activeElement: unknown } };
afterEach(() => { delete g.document; });

function linked() {
  const a = new Y.Doc();
  const b = new Y.Doc();
  a.on('update', (u: Uint8Array, origin: unknown) => { if (origin !== 'relay') Y.applyUpdate(b, u, 'relay'); });
  b.on('update', (u: Uint8Array, origin: unknown) => { if (origin !== 'relay') Y.applyUpdate(a, u, 'relay'); });
  return [a, b] as const;
}

describe('bindTextField', () => {
  it('what one person types shows in the other\'s field, and their caret stays on their words', () => {
    const [a, b] = linked();
    const fa = new FakeField();
    const fb = new FakeField();
    bindTextField(fa as unknown as HTMLInputElement, a.getText('t'));
    bindTextField(fb as unknown as HTMLInputElement, b.getText('t'));
    fa.type('world');
    expect(fb.value).toBe('world');
    // b is typing at the end of "world"; a adds a word in front.
    g.document = { activeElement: fb };
    fb.setSelectionRange(5, 5);
    fa.setSelectionRange(0, 0);
    fa.type('hello ');
    expect(fb.value).toBe('hello world');
    expect(fb.selectionStart).toBe(11);
    fb.type('!');
    expect(fa.value).toBe('hello world!');
  });

  it('a title stays one line, and a full board refuses growth but not deletion', () => {
    const doc = new Y.Doc();
    const f = new FakeField();
    let full = false;
    let refused = 0;
    bindTextField(f as unknown as HTMLInputElement, doc.getText('t'), {
      oneLine: true, mayGrow: () => !full, onRefused: () => refused++,
    });
    f.type('a\nb');
    expect(doc.getText('t').toString()).toBe('a b');
    full = true;
    f.type('c');
    expect(f.value).toBe('a b');
    expect(refused).toBe(1);
    f.value = 'a';
    f.setSelectionRange(1, 1);
    f.fire('input');
    expect(doc.getText('t').toString()).toBe('a');
  });

  it('does not write into a field while an input method is composing, and catches up after', () => {
    const [a, b] = linked();
    const fa = new FakeField();
    const fb = new FakeField();
    bindTextField(fa as unknown as HTMLInputElement, a.getText('t'));
    bindTextField(fb as unknown as HTMLInputElement, b.getText('t'));
    fb.fire('compositionstart');
    fb.type('に');
    fa.type('x');
    // b's field is left alone mid-composition...
    expect(fb.value).toBe('に');
    fb.fire('compositionend');
    // ...and shows both once it ends.
    expect(fb.value).toBe(b.getText('t').toString());
    expect(fa.value).toBe(a.getText('t').toString());
    expect(fa.value.length).toBe(2);
  });
});
