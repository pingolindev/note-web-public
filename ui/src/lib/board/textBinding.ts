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
 * A text field kept in step with a Y.Text: what is typed goes into the
 * Y.Text as the one edit it is, and what another device types appears in the
 * field without moving this person's caret off the words it was on.
 *
 * While an input method is composing (Japanese, Chinese, Korean, a phone's
 * suggestions), the field is not written into: that would end the
 * composition. A change that arrives meanwhile is shown when it ends.
 */

import type * as Y from 'yjs';
import { diffRange, LOCAL } from './model';

type DeltaOp = { insert?: unknown; retain?: number; delete?: number };

/**
 * Where index `at` of the old text is in the new one, after `delta`. Text
 * inserted exactly at the caret goes after it; a caret inside deleted text
 * goes to where the deletion was.
 */
export function moveIndex(delta: readonly DeltaOp[], at: number): number {
  let old = 0;
  let moved = at;
  for (const op of delta) {
    if (op.retain !== undefined) {
      old += op.retain;
    } else if (op.insert !== undefined) {
      const length = typeof op.insert === 'string' ? op.insert.length : 1;
      if (old < at) moved += length;
    } else if (op.delete !== undefined) {
      const end = old + op.delete;
      if (end <= at) moved -= op.delete;
      else if (old < at) moved -= at - old;
      old = end;
    }
  }
  return moved;
}

export interface BindOptions {
  /** May this field grow right now? False when the board is full. */
  mayGrow?: () => boolean;
  /** After the field refused to grow. */
  onRefused?: () => void;
  /** Called after every change this field made. */
  onEdit?: () => void;
  /** Line breaks become spaces (a title). */
  oneLine?: boolean;
}

/** Keep `field` and `text` in step until the returned function is called. */
export function bindTextField(
  field: HTMLTextAreaElement | HTMLInputElement,
  text: Y.Text,
  options: BindOptions = {},
): () => void {
  let composing = false;
  /** The text as the field last showed it in step with the Y.Text: what a local edit is measured from. */
  let last = text.toString();
  /** Changes from elsewhere since `last`, while the field could not show them (composing). */
  let missed: DeltaOp[][] = [];
  field.value = last;

  const mapThroughMissed = (at: number) => missed.reduce((i, delta) => moveIndex(delta, i), at);

  /** Send what was typed since `last`, as one edit, where those words are now. */
  const push = () => {
    let value = field.value;
    if (options.oneLine && /[\r\n]/.test(value)) {
      const caret = field.selectionStart ?? value.length;
      value = value.replace(/[\r\n]+/g, ' ');
      field.value = value;
      field.setSelectionRange(caret, caret);
    }
    if (value.length > last.length && options.mayGrow && !options.mayGrow()) {
      const caret = Math.max(0, (field.selectionStart ?? value.length) - (value.length - last.length));
      field.value = last;
      field.setSelectionRange(caret, caret);
      options.onRefused?.();
      return;
    }
    const { start, removed, added } = diffRange(last, value);
    if (removed === 0 && !added) return;
    const from = mapThroughMissed(start);
    const to = Math.max(from, mapThroughMissed(start + removed));
    const edit = () => {
      if (to > from) text.delete(from, to - from);
      if (added) text.insert(from, added);
    };
    if (text.doc) text.doc.transact(edit, LOCAL);
    else edit();
    const now = text.toString();
    if (missed.length > 0 || now !== value) {
      // The field was behind: it shows the whole text now, the caret after the words typed.
      field.value = now;
      field.setSelectionRange(from + added.length, from + added.length);
    }
    missed = [];
    last = now;
    options.onEdit?.();
  };

  const pull = (delta: readonly DeltaOp[]) => {
    const value = text.toString();
    if (value === field.value) {
      last = value;
      return;
    }
    const focused = typeof document !== 'undefined' && document.activeElement === field;
    const start = moveIndex(delta, field.selectionStart ?? 0);
    const end = moveIndex(delta, field.selectionEnd ?? 0);
    field.value = value;
    if (focused) field.setSelectionRange(start, end);
    last = value;
  };

  const onInput = () => { if (!composing) push(); };
  const onStart = () => { composing = true; };
  const onEnd = () => {
    composing = false;
    push();
    if (missed.length > 0) {
      // Nothing was typed after all, and others' words came meanwhile.
      const caret = mapThroughMissed(field.selectionStart ?? 0);
      field.value = text.toString();
      field.setSelectionRange(caret, caret);
      last = field.value;
      missed = [];
    }
  };
  const observer = (event: Y.YTextEvent, tr: Y.Transaction) => {
    // This field's own edit: it already shows it.
    if (tr.local && tr.origin === LOCAL && field.value === text.toString()) {
      last = field.value;
      return;
    }
    if (composing) {
      missed.push(event.delta as DeltaOp[]);
      return;
    }
    pull(event.delta as DeltaOp[]);
  };

  field.addEventListener('input', onInput);
  field.addEventListener('compositionstart', onStart);
  field.addEventListener('compositionend', onEnd);
  text.observe(observer);
  return () => {
    field.removeEventListener('input', onInput);
    field.removeEventListener('compositionstart', onStart);
    field.removeEventListener('compositionend', onEnd);
    text.unobserve(observer);
  };
}
