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
import { createValueSync } from './editorValueSync';

/**
 * A model of NoteEditor and its parent: the editor reports every edit
 * (`emitted` then the parent's setter), the parent's setter fires `changed`
 * synchronously like a Solid effect, and `defer` is a microtask queue the test
 * drains by hand, with a cap so a loop shows up as a failure, not a hang.
 */
function harness(initial: string, parentStores: (t: string) => string = (t) => t) {
  let doc = initial;
  let value = initial;
  const queue: Array<() => void> = [];
  let replaces = 0;
  const sync = createValueSync({
    doc: () => doc,
    value: () => value,
    replace: (text) => { replaces++; edit(text); },
    defer: (fn) => { queue.push(fn); },
  });
  const setValue = (v: string) => {
    if (v === value) return;
    value = v;
    sync.changed(v);
  };
  // One editor transaction: the doc changes, the editor reports it, the
  // parent stores (possibly transformed) text.
  function edit(text: string) {
    doc = text;
    sync.emitted(text);
    setValue(parentStores(text));
  }
  function drain(cap = 50): boolean {
    let n = 0;
    while (queue.length) {
      if (n++ >= cap) return false;
      queue.shift()!();
    }
    return true;
  }
  sync.changed(initial); // the effect's first run, at mount
  return { edit, drain, setValue, doc: () => doc, value: () => value, replaces: () => replaces, queued: () => queue.length };
}

describe('editor value sync', () => {
  it('two edits in one task settle on the newer text instead of looping', () => {
    const h = harness('plain words');
    h.drain();
    h.edit('plain word');   // e.g. the keyboard's delete ...
    h.edit('plain wor');    // ... and a second change in the same task
    expect(h.drain()).toBe(true);
    expect(h.doc()).toBe('plain wor');
    expect(h.value()).toBe('plain wor');
    expect(h.replaces()).toBe(0);
  });

  it('an echo of the editor\'s own edit queues nothing', () => {
    const h = harness('');
    h.drain();
    h.edit('a');
    expect(h.queued()).toBe(0);
  });

  it('a genuine outside change (Discard\'s reset) reaches the editor once', () => {
    const h = harness('');
    h.drain();
    h.edit('plain words');
    h.setValue('');
    expect(h.drain()).toBe(true);
    expect(h.doc()).toBe('');
    expect(h.replaces()).toBe(1);
  });

  it('applies the parent\'s value as it is when the step runs, not a captured one', () => {
    const h = harness('');
    h.drain();
    h.setValue('first');   // outside change queued ...
    h.setValue('second');  // ... and superseded before it runs
    expect(h.drain()).toBe(true);
    expect(h.doc()).toBe('second');
  });

  it('a parent that transforms the text converges in one round', () => {
    const h = harness('', (t) => t.trimEnd());
    h.drain();
    h.edit('word ');
    expect(h.drain()).toBe(true);
    expect(h.doc()).toBe('word');
    expect(h.value()).toBe('word');
    expect(h.replaces()).toBe(1);
  });

  it('the mount-time run does not rewrite a doc that already holds the value', () => {
    const h = harness('loaded note');
    expect(h.drain()).toBe(true);
    expect(h.replaces()).toBe(0);
  });
});
