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
 * An open board: its document, its undo history, how full it is, and who is
 * told when it changes. No DOM and no Solid, so it is tested as it is used.
 *
 * Every change reaches `onChange`, whatever made it: this window, the undo
 * history, a peer's live update through the collab relay (lib/collab applies
 * it to this same document) or a newer save taken in from the store (`take`).
 * The window shows the board and saves it from there, so a remote change is
 * shown and saved like a local one.
 */

import * as Y from 'yjs';
import { AUTO, BOARD_MAX_BYTES, boardMarkdown, encodeState, loadBoard, LOCAL, readBoard, rebuildFromMarkdown, type BoardView } from './model';
import { fromB64Fast, toB64Fast } from '../fastBase64';
import { errorLine } from '../errorLine';

/** The origin of a state taken in from a save (the store's row). */
export const FROM_STORE = 'board-store';

/** The base64 a note keeps its board in, from the state's bytes. */
export function stateToBase64(state: Uint8Array): string {
  return toB64Fast(state, (bytes) => {
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  });
}

/** The state's bytes from a note's `board_state`; null when it holds none that reads. */
export function stateFromBase64(b64: string | null | undefined): Uint8Array | null {
  if (!b64 || typeof b64 !== 'string') return null;
  try {
    const bytes = fromB64Fast(b64);
    return bytes.length > 0 ? bytes : null;
  } catch {
    return null;
  }
}

/**
 * The document a note's board opens as: its saved state, or, when it has
 * none that reads, the board its text describes (built the same way on every
 * device, lib/board/model rebuildFromMarkdown).
 */
export function openBoardDoc(state: string | null | undefined, body: string): Y.Doc {
  const bytes = stateFromBase64(state);
  if (bytes) {
    try {
      return loadBoard(bytes);
    } catch (e) {
      console.warn('[note/board] saved board did not read; using its text', errorLine(e));
    }
  }
  return loadBoard(rebuildFromMarkdown(body));
}

export class BoardSession {
  readonly doc: Y.Doc;
  readonly undo: Y.UndoManager;
  private listeners = new Set<(local: boolean) => void>();
  private cached: BoardView | null = null;
  /** The last exact size, and the bytes of updates since: an upper bound without encoding the board. */
  private measured: number;
  private since = 0;
  private onUpdate = (update: Uint8Array, origin: unknown) => {
    this.cached = null;
    this.since += update.byteLength;
    // What this device writes by itself (AUTO: the note's people, a card's
    // reminder) is this window's change too, saved as typing is: never undone,
    // but never left to a timer that a close cancels.
    const local = origin === LOCAL || origin === AUTO || origin === this.undo;
    for (const fn of [...this.listeners]) fn(local);
  };

  constructor(doc: Y.Doc, readonly max = BOARD_MAX_BYTES) {
    this.doc = doc;
    this.measured = encodeState(doc).byteLength;
    this.undo = new Y.UndoManager([doc.getMap('columns'), doc.getMap('cards')], {
      trackedOrigins: new Set([LOCAL]),
      captureTimeout: 500,
    });
    doc.on('update', this.onUpdate);
  }

  /** The board as it is shown (read again only after a change). */
  view(): BoardView {
    if (!this.cached) this.cached = readBoard(this.doc);
    return this.cached;
  }

  /** What the note's `body` is: the board written as text. */
  markdown(): string {
    return boardMarkdown(this.view());
  }

  /** The state as it is saved, base64. */
  state(): string {
    return stateToBase64(encodeState(this.doc));
  }

  /**
   * Take in a state saved elsewhere (a newer row from a sync, or the server's
   * after a refused save). Nothing of this board's is replaced: the two are
   * merged, and taking in the same state twice changes nothing.
   */
  take(state: string | null | undefined): void {
    const bytes = stateFromBase64(state);
    if (!bytes) return;
    try {
      Y.applyUpdate(this.doc, bytes, FROM_STORE);
    } catch (e) {
      console.warn('[note/board] a saved board did not read', errorLine(e));
    }
  }

  /** `fn(local)` after every change; `local` when this window made it, undid it, or wrote it by itself (AUTO). */
  onChange(fn: (local: boolean) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** The board holds as much as it may: nothing more is added until something goes. */
  full(): boolean {
    if (this.measured + this.since < this.max) return false;
    this.measured = encodeState(this.doc).byteLength;
    this.since = 0;
    return this.measured >= this.max;
  }

  destroy(): void {
    this.doc.off('update', this.onUpdate);
    this.undo.destroy();
    this.listeners.clear();
  }
}
