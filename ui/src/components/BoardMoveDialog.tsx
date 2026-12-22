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
 * "Move to…": a card's column and its place there, chosen from two lists.
 * The way to move a card without dragging it, on any device.
 */

import { Component, For, createMemo, createSignal } from 'solid-js';
import type { BoardSession } from '../lib/board/session';
import { placeOf } from '../lib/board/model';
import NoteToolDialog from './NoteToolDialog';
import { t } from '../lib/i18n';

interface Props {
  session: BoardSession;
  cardId: string;
  onMove: (column: string, index: number) => void;
  onClose: () => void;
}

let moveDialogs = 0;

const BoardMoveDialog: Component<Props> = (props) => {
  const uid = `board-move-${++moveDialogs}`;
  const columns = () => props.session.view().columns;
  const from = placeOf(props.session.doc, props.cardId);
  const [column, setColumn] = createSignal(from?.column ?? columns()[0]?.id ?? '');
  /** The other cards of the chosen column: a place is one of the gaps among them. */
  const others = createMemo(() => columns().find(c => c.id === column())?.cards.filter(c => c.id !== props.cardId).length ?? 0);
  const [index, setIndex] = createSignal(from?.index ?? 0);

  const pickColumn = (id: string) => {
    setColumn(id);
    // Back where it is, or at the end of another column.
    setIndex(id === from?.column ? from.index : columns().find(c => c.id === id)?.cards.length ?? 0);
  };

  return (
    <NoteToolDialog title={t('board.moveCard')} onClose={props.onClose}>
      <div class="board-move-dialog">
        <label for={`${uid}-column`}>{t('board.column')}</label>
        <select id={`${uid}-column`} value={column()} onChange={(e) => pickColumn(e.currentTarget.value)}>
          <For each={columns()}>
            {(c) => <option value={c.id}>{c.title || t('board.untitledColumn')}</option>}
          </For>
        </select>
        <label for={`${uid}-position`}>{t('board.position')}</label>
        <select id={`${uid}-position`} value={String(index())} onChange={(e) => setIndex(Number(e.currentTarget.value))}>
          <For each={Array.from({ length: others() + 1 }, (_, i) => i)}>
            {(i) => <option value={String(i)}>{i + 1}</option>}
          </For>
        </select>
        <button
          class="btn btn-sm"
          disabled={!column()}
          onClick={() => props.onMove(column(), Math.min(index(), others()))}
        >{t('board.move')}</button>
      </div>
    </NoteToolDialog>
  );
};

export default BoardMoveDialog;
