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
 * One card, open: its title and details, labels, due date, the people it is
 * given to, its checklist and the note's files it points at. Every text is
 * kept in step with the board's document as it is typed
 * (lib/board/textBinding), so two people in the same card both keep their
 * words. "Move to…" and "Delete card" are here, so a card can be moved and
 * removed without dragging anything.
 */

import { Component, For, Show, createMemo, createSignal, onCleanup, onMount } from 'solid-js';
import { createStore, reconcile } from 'solid-js/store';
import type { BoardSession } from '../lib/board/session';
import {
  addItem, cardMap, CARD_TEXT_MAX, CARD_TITLE_MAX, deleteCard, deleteItem, ITEM_TEXT_MAX, itemMap, LABEL_MAX,
  readPeople, setAssignee, setAttachment, setDue, setItemDone, setLabel, yText, type CardView,
} from '../lib/board/model';
import { bindTextField } from '../lib/board/textBinding';
import { dueDay, initialsOf, labelHue, progress } from '../lib/board/cardFace';
import { shownAs } from './boardPeople';
import NoteToolDialog from './NoteToolDialog';
import { confirmAction } from './ConfirmDialog';
import UpgradePrompt from './UpgradePrompt';
import { formatReminder } from '../lib/reminderSchedule';
import type { ReminderLine } from '../lib/freePlan';
import { t } from '../lib/i18n';

/** One of the note's files, as a card shows it. */
export interface BoardFile { id: string; name: string; isImage: boolean; url?: string }

/** What turning a card's reminder on or off came to (CardReminders.set). */
export type CardReminderOutcome = 'ok' | 'past' | 'upgrade' | 'error' | ReminderLine;

/** Reminders for cards' due dates (lib/board/cardReminder): the note's owner's only. */
export interface CardReminders {
  /** When a card's reminder fires (ISO), as this device knows it; null when it does not. */
  when: (reminderId: string | null) => string | null;
  /**
   * Turn a card's reminder on or off: 'past' (the date has gone), the free
   * plan's full line (as many reminders wait as it keeps), 'upgrade' (any
   * other 402) or 'error'.
   */
  set: (cardId: string, on: boolean) => Promise<CardReminderOutcome>;
}

interface Props {
  session: BoardSession;
  cardId: string;
  readOnly: boolean;
  /** May the board take more words? (Says so itself when it may not.) */
  room: () => boolean;
  /** The note's files (its attachments), for a card to point at. */
  files: () => BoardFile[];
  /** Absent where reminders cannot be set (anyone but the note's owner). */
  reminders?: CardReminders;
  /** A person was given the card here (to tell them: lib/board/cardNotice). */
  onAssigned?: (personId: string) => void;
  onOpenFile: (id: string) => void;
  onClose: () => void;
  onMove: () => void;
}

let dialogs = 0;

const BoardCardDialog: Component<Props> = (props) => {
  const uid = `board-card-${++dialogs}`;
  const doc = props.session.doc;
  let title: HTMLTextAreaElement | undefined;
  let details: HTMLTextAreaElement | undefined;
  let newItem: HTMLInputElement | undefined;
  const read = (): CardView | null => {
    for (const col of props.session.view().columns) {
      const c = col.cards.find(k => k.id === props.cardId);
      if (c) return c;
    }
    return props.session.view().loose.find(k => k.id === props.cardId) ?? null;
  };
  const [card, setCard] = createStore<{ v: CardView | null }>({ v: structuredClone(read()) });
  const [people, setPeopleShown] = createSignal(readPeople(doc));
  /** One undo step per change made here (typing aside). */
  const act = (change: () => void) => {
    props.session.undo.stopCapturing();
    change();
    props.session.undo.stopCapturing();
  };

  const fit = (el: HTMLTextAreaElement | undefined) => {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  };

  onMount(() => {
    const titleText = yText(cardMap(doc, props.cardId), 'title');
    const detailsText = yText(cardMap(doc, props.cardId), 'text');
    if (title && titleText) {
      onCleanup(bindTextField(title, titleText, { oneLine: true, mayGrow: props.room, onEdit: () => fit(title) }));
    }
    if (details && detailsText) {
      onCleanup(bindTextField(details, detailsText, { mayGrow: props.room, onEdit: () => fit(details) }));
    }
    const off = props.session.onChange(() => {
      setCard('v', reconcile(structuredClone(read()), { key: 'id', merge: false }));
      setPeopleShown(readPeople(doc));
      // Another device's words change the heights too.
      fit(title);
      fit(details);
    });
    onCleanup(off);
    fit(title);
    fit(details);
    if (!props.readOnly && title && !title.value) title.focus();
  });

  const remove = async () => {
    if (!(await confirmAction({
      message: t('board.deleteCardQuestion'),
      detail: t('board.undoBringsBack'),
      confirmLabel: t('board.deleteCard'),
      destructive: true,
    }))) return;
    act(() => deleteCard(doc, props.cardId));
    props.onClose();
  };

  // ── Labels ─────────────────────────────────────────────────────────────
  /** Every label on the board, for the field's suggestions. */
  const boardLabels = createMemo(() => {
    void card.v;
    const all = new Set<string>();
    for (const col of props.session.view().columns) for (const c of col.cards) c.labels.forEach(l => all.add(l));
    return [...all].sort((a, b) => a.localeCompare(b));
  });
  const addLabel = (field: HTMLInputElement) => {
    const label = field.value.trim();
    if (!label || !props.room()) return;
    act(() => setLabel(doc, props.cardId, label, true));
    field.value = '';
  };

  // ── Checklist ──────────────────────────────────────────────────────────
  const addChecklistItem = () => {
    const text = newItem?.value.trim() ?? '';
    if (!text || !props.room()) return;
    act(() => addItem(doc, props.cardId, text));
    if (newItem) newItem.value = '';
    newItem?.focus();
  };
  const ItemText: Component<{ itemId: string }> = (p) => {
    let field: HTMLInputElement | undefined;
    onMount(() => {
      const text = yText(itemMap(doc, props.cardId, p.itemId), 'text');
      if (field && text) onCleanup(bindTextField(field, text, { oneLine: true, mayGrow: props.room }));
    });
    return (
      <input
        ref={field}
        class="board-item-text"
        maxLength={ITEM_TEXT_MAX}
        aria-label={t('checklist.listItem')}
        readOnly={props.readOnly}
      />
    );
  };

  // ── People ─────────────────────────────────────────────────────────────
  /** Who can be picked: everyone in the note, and anyone the card is given to still. */
  const pickable = createMemo(() => {
    const assigned = new Set(card.v?.assignees ?? []);
    return [...people()].filter(([id, p]) => p.current !== false || assigned.has(id));
  });

  // ── Files ──────────────────────────────────────────────────────────────
  const attached = createMemo(() => {
    const ids = new Set(card.v?.attachments ?? []);
    return props.files().filter(f => ids.has(f.id.toLowerCase()) || ids.has(f.id));
  });
  const attachable = createMemo(() => {
    const ids = new Set(card.v?.attachments ?? []);
    return props.files().filter(f => !ids.has(f.id.toLowerCase()) && !ids.has(f.id));
  });

  const done = () => progress(card.v?.items ?? []);

  // ── Reminder ───────────────────────────────────────────────────────────
  const [reminding, setReminding] = createSignal(false);
  const [remindProblem, setRemindProblem] = createSignal<Exclude<CardReminderOutcome, 'ok'> | null>(null);
  /** The upgrade prompt's line: the free plan's limit when that was it, else reminders are Premium. */
  const upgradeWords = () => {
    const problem = remindProblem();
    if (problem && typeof problem === 'object' && problem.kind === 'full') return t('reminders.freeFull', { max: problem.max });
    return problem === 'upgrade' ? t('reminders.premiumOnly') : null;
  };
  const toggleReminder = async (field: HTMLInputElement) => {
    const on = field.checked;
    setReminding(true);
    setRemindProblem(null);
    const outcome = await props.reminders!.set(props.cardId, on);
    setReminding(false);
    if (outcome !== 'ok') setRemindProblem(outcome);
    // Shows what the card now has, whatever was asked.
    field.checked = !!card.v?.reminder;
  };

  return (
    <NoteToolDialog title={t('board.card')} onClose={props.onClose} focusTitle>
      <Show when={card.v}>
        <div class="board-card-dialog">
          <textarea
            ref={title}
            class="board-card-dialog-title"
            rows={1}
            maxLength={CARD_TITLE_MAX}
            placeholder={t('board.cardTitle')}
            aria-label={t('board.cardTitle')}
            readOnly={props.readOnly}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); details?.focus(); }
            }}
          />

          {/* Labels */}
          <section class="board-card-section" aria-labelledby={`${uid}-labels`}>
            <h3 id={`${uid}-labels`} class="board-card-section-title">{t('board.labels')}</h3>
            <div class="board-label-row">
              <For each={card.v!.labels}>
                {(label) => (
                  <span class="board-label" style={{ '--label-hue': String(labelHue(label)) }}>
                    <span>{label}</span>
                    <Show when={!props.readOnly}>
                      <button
                        class="board-label-remove"
                        aria-label={t('board.removeLabel', { label })}
                        title={t('board.removeLabel', { label })}
                        onClick={() => act(() => setLabel(doc, props.cardId, label, false))}
                      >
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>
                      </button>
                    </Show>
                  </span>
                )}
              </For>
              <Show when={!props.readOnly}>
                <input
                  class="board-label-input"
                  list={`${uid}-label-list`}
                  maxLength={LABEL_MAX}
                  placeholder={t('board.addLabel')}
                  aria-label={t('board.addLabel')}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); addLabel(e.currentTarget); }
                  }}
                  onChange={(e) => addLabel(e.currentTarget)}
                />
                <datalist id={`${uid}-label-list`}>
                  <For each={boardLabels().filter(l => !card.v!.labels.includes(l))}>{(l) => <option value={l} />}</For>
                </datalist>
              </Show>
            </div>
          </section>

          {/* Due date */}
          <section class="board-card-section" aria-labelledby={`${uid}-due`}>
            <h3 id={`${uid}-due`} class="board-card-section-title">{t('board.dueDate')}</h3>
            <div class="board-due-row">
              <input
                type="date"
                class="board-due-input"
                value={dueDay(card.v!.due)}
                aria-labelledby={`${uid}-due`}
                readOnly={props.readOnly}
                disabled={props.readOnly}
                onChange={(e) => act(() => setDue(doc, props.cardId, e.currentTarget.value || null))}
              />
              <Show when={card.v!.due && !props.readOnly}>
                <button class="btn btn-sm btn-secondary" onClick={() => act(() => setDue(doc, props.cardId, null))}>{t('board.clearDue')}</button>
              </Show>
            </div>
            <Show when={props.reminders && card.v!.due}>
              <label class="board-remind">
                <input
                  type="checkbox"
                  checked={!!card.v!.reminder}
                  disabled={reminding()}
                  onChange={(e) => void toggleReminder(e.currentTarget)}
                />
                <span>{t('reminders.remindMe')}</span>
                <Show when={props.reminders!.when(card.v!.reminder)}>
                  {(when) => <span class="board-remind-when">{formatReminder(when())}</span>}
                </Show>
              </label>
              <Show when={upgradeWords()}>
                {(words) => <UpgradePrompt message={words()} />}
              </Show>
              <Show when={remindProblem() === 'past'}>
                <p class="hint-text" role="alert">{t('reminders.pickFutureTime')}</p>
              </Show>
              <Show when={remindProblem() === 'error'}>
                <p class="hint-text" role="alert">{t('common.tryAgainConnection')}</p>
              </Show>
            </Show>
          </section>

          {/* People */}
          <Show when={pickable().length > 1 || (card.v!.assignees.length > 0)}>
            <section class="board-card-section" aria-labelledby={`${uid}-people`}>
              <h3 id={`${uid}-people`} class="board-card-section-title">{t('board.assignedTo')}</h3>
              <div class="board-people-row" role="group" aria-labelledby={`${uid}-people`}>
                <For each={pickable()}>
                  {([id, person]) => {
                    const on = () => card.v!.assignees.includes(id);
                    return (
                      <button
                        class="board-person"
                        classList={{ on: on(), gone: person.current === false }}
                        role="checkbox"
                        aria-checked={on()}
                        disabled={props.readOnly}
                        onClick={() => {
                          const giving = !on();
                          act(() => setAssignee(doc, props.cardId, id, giving));
                          if (giving) props.onAssigned?.(id);
                        }}
                      >
                        <span class="board-avatar" aria-hidden="true">{initialsOf(shownAs(person))}</span>
                        <span class="board-person-name">{shownAs(person)}</span>
                      </button>
                    );
                  }}
                </For>
              </div>
            </section>
          </Show>

          <textarea
            ref={details}
            class="board-card-dialog-details"
            rows={4}
            maxLength={CARD_TEXT_MAX}
            placeholder={t('board.cardDetails')}
            aria-label={t('board.cardDetails')}
            readOnly={props.readOnly}
          />

          {/* Checklist */}
          <section class="board-card-section" aria-labelledby={`${uid}-items`}>
            <h3 id={`${uid}-items`} class="board-card-section-title">
              {t('board.checklist')}
              <Show when={done().total > 0}>
                <span class="board-card-section-count">{t('board.itemsDone', { done: done().done, count: done().total })}</span>
              </Show>
            </h3>
            <ul class="board-items">
              {/* Keyed by item: each field stays bound to its own item's words. */}
              <For each={card.v!.items}>
                {(item) => (
                  <li class="board-item" classList={{ done: item.done }}>
                    <label class="checklist-checkbox-hit">
                      <input
                        type="checkbox"
                        class="checklist-checkbox"
                        checked={item.done}
                        disabled={props.readOnly}
                        aria-label={item.text || t('checklist.listItem')}
                        onChange={(e) => act(() => setItemDone(doc, props.cardId, item.id, e.currentTarget.checked))}
                      />
                    </label>
                    <ItemText itemId={item.id} />
                    <Show when={!props.readOnly}>
                      <button
                        class="btn-icon board-item-delete"
                        aria-label={t('checklist.deleteItem')}
                        title={t('checklist.deleteItem')}
                        onClick={() => act(() => deleteItem(doc, props.cardId, item.id))}
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>
                      </button>
                    </Show>
                  </li>
                )}
              </For>
            </ul>
            <Show when={!props.readOnly}>
              <div class="board-item-add">
                <input
                  ref={newItem}
                  class="board-item-text"
                  maxLength={ITEM_TEXT_MAX}
                  placeholder={t('board.addItem')}
                  aria-label={t('board.addItem')}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); addChecklistItem(); }
                  }}
                />
                <button class="btn btn-sm btn-secondary" onClick={addChecklistItem}>{t('board.addItem')}</button>
              </div>
            </Show>
          </section>

          {/* Files: the note's attachments this card points at */}
          <Show when={attached().length > 0 || (!props.readOnly && attachable().length > 0)}>
            <section class="board-card-section" aria-labelledby={`${uid}-files`}>
              <h3 id={`${uid}-files`} class="board-card-section-title">{t('board.files')}</h3>
              <ul class="board-files">
                <For each={attached()}>
                  {(file) => (
                    <li class="board-file">
                      <button class="board-file-open" onClick={() => props.onOpenFile(file.id)} aria-label={t('board.openFile', { name: file.name })}>
                        <Show when={file.isImage && file.url} fallback={
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
                        }>
                          <img src={file.url} alt="" class="board-file-thumb" />
                        </Show>
                        <span class="board-file-name">{file.name}</span>
                      </button>
                      <Show when={!props.readOnly}>
                        <button
                          class="btn-icon"
                          aria-label={t('board.removeFile', { name: file.name })}
                          title={t('board.removeFile', { name: file.name })}
                          onClick={() => act(() => setAttachment(doc, props.cardId, file.id.toLowerCase(), false))}
                        >
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>
                        </button>
                      </Show>
                    </li>
                  )}
                </For>
              </ul>
              <Show when={!props.readOnly && attachable().length > 0}>
                <select
                  class="board-file-pick"
                  aria-label={t('board.attachFile')}
                  value=""
                  onChange={(e) => {
                    const id = e.currentTarget.value;
                    e.currentTarget.value = '';
                    if (id) act(() => setAttachment(doc, props.cardId, id.toLowerCase(), true));
                  }}
                >
                  <option value="">{t('board.attachFile')}</option>
                  <For each={attachable()}>{(f) => <option value={f.id}>{f.name}</option>}</For>
                </select>
              </Show>
            </section>
          </Show>

          <Show when={!props.readOnly}>
            <div class="board-card-dialog-actions">
              <button class="btn btn-sm btn-secondary" onClick={props.onMove}>{t('board.moveTo')}</button>
              <button class="btn btn-sm btn-danger" onClick={() => void remove()}>{t('board.deleteCard')}</button>
            </div>
          </Show>
        </div>
      </Show>
    </NoteToolDialog>
  );
};

export default BoardCardDialog;
