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

import { Component, Show, onCleanup, onMount } from 'solid-js';
import { getDraft, removeDraft } from '../lib/noteDb';
import type { NewNoteInit, NewNoteMode } from '../lib/newNote';
import { boardsOffered } from '../lib/board/offered';
import { t } from '../lib/i18n';

type Mode = NewNoteMode;

interface Props {
  /**
   * Open a new note in the note window, which saves it as it is written
   * (lib/newNote), growing out of `source` (lib/noteWindowTransition): this
   * row for its own taps, a phone's button for the parent's. None for a `/new`
   * link, something shared into the app, or a draft: those open plainly.
   */
  onNew: (init: NewNoteInit, source?: Element) => void;
  /**
   * Open a new note at once, prefilled. Set by the `/new` deep link, the
   * quick-capture widget and share-into-app on Android. Read once on mount.
   */
  initial?: { mode?: Mode; title?: string; body?: string; shared?: string };
  /**
   * Hands the parent the openers. On phones the collapsed "Take a note..." row
   * is hidden and the compose triggers live outside this component, the
   * notebook line's icon pair in a narrow mouse window, the floating buttons on
   * touch.
   */
  bind?: (api: {
    expandText: (source?: Element) => void;
    expandList: (source?: Element) => void;
    expandBoard: (source?: Element) => void;
    expanded: () => boolean;
    /** Open a new note from a `/new` link that arrived after mount. */
    openWith: (init: { mode?: Mode; title?: string; body?: string; shared?: string }) => Promise<void>;
  } | null) => void;
}

/**
 * Where a new note starts: the "Take a note..." row and its quick list button.
 *
 * It is not the note's editor and has no Save or Discard: a new note is
 * written in the note window and saved as it is written, with the note's
 * tools there from its first word (lib/newNote), so this only opens one.
 */
const NoteComposer: Component<Props> = (props) => {
  /** The "Take a note…" row: the window grows out of it, at the top where the row is. */
  let row: HTMLDivElement | undefined;
  const expandText = (source?: Element) => props.onNew({ mode: 'text' }, source ?? row);
  const expandList = (source?: Element) => props.onNew({ mode: 'checklist' }, source ?? row);
  const expandBoard = (source?: Element) => props.onNew({ mode: 'board' }, source ?? row);
  const openWith = async (init: { mode?: Mode; title?: string; body?: string; shared?: string }) => props.onNew(init);

  // The draft the old composer kept while a note was being written in it,
  // left behind by a crash: opened as a new note, which makes it at once
  // (it has words). Its sentinel id is that composer's.
  const COMPOSER_DRAFT_ID = '__pingolin-composer__';
  onMount(() => {
    if (props.initial) { props.onNew(props.initial); return; }
    void getDraft(COMPOSER_DRAFT_ID).then((draft) => {
      if (!draft) return;
      void removeDraft(COMPOSER_DRAFT_ID);
      props.onNew({
        mode: draft.checklistItems ? 'checklist' : 'text',
        title: draft.title,
        body: draft.body,
        items: draft.checklistItems,
        labels: draft.labels,
        color: draft.color,
        notebookId: draft.notebookId,
      });
    });
  });

  // Nothing is ever expanded here now: a new note is the note window.
  onMount(() => props.bind?.({ expandText, expandList, expandBoard, expanded: () => false, openWith }));
  onCleanup(() => props.bind?.(null));

  return (
    <div class="composer" ref={row}>
      <div class="composer-collapsed">
        {/* The whole box is this button: its ::before covers the box, edges
            and padding included (index.css), so a click anywhere on it opens a
            note, as does Enter or Space. The quick buttons sit above it, beside
            it rather than inside it, each with its own action. */}
        <button type="button" class="composer-placeholder" onClick={() => expandText()}>{t('composer.placeholder')}</button>
        <div class="composer-quick-actions">
          <button
            class="composer-quick-btn"
            title={t('composer.newList')}
            aria-label={t('composer.newList')}
            onClick={(e) => { e.stopPropagation(); expandList(); }}
          >
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="3" y="5" width="6" height="6" rx="1"/>
              <path d="M5 8l1.5 1.5L9 6"/>
              <line x1="13" y1="8" x2="21" y2="8"/>
              <rect x="3" y="13" width="6" height="6" rx="1"/>
              <line x1="13" y1="16" x2="21" y2="16"/>
            </svg>
          </button>
          <Show when={boardsOffered()}>
            <button
              class="composer-quick-btn"
              title={t('composer.newBoard')}
              aria-label={t('composer.newBoard')}
              onClick={(e) => { e.stopPropagation(); expandBoard(); }}
            >
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <rect x="3" y="3" width="18" height="18" rx="2"/><line x1="8" y1="7" x2="8" y2="15"/><line x1="12" y1="7" x2="12" y2="11"/><line x1="16" y1="7" x2="16" y2="13"/>
              </svg>
            </button>
          </Show>
        </div>
      </div>
    </div>
  );
};

export default NoteComposer;
