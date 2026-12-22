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
 * A board in the note window: columns of cards (lib/board/model).
 *
 * Everything here changes the board's document and nothing else; the window
 * shows it from that document and saves it (NoteModal), and the collab
 * session carries the same changes to anyone else in the note. So a card
 * dragged here, moved with the keyboard, or moved by somebody else all redraw
 * the same way.
 *
 * Every action has a way without a pointer: a card is a button (Enter opens
 * it, Alt and the arrow keys move it, its window has "Move to…" and "Delete
 * card"), and a column's actions are in its menu.
 *
 * Touch: a card is picked up by holding it (as the grid's cards are), so a
 * finger that moves at once scrolls the board instead. Held near an edge, a
 * card scrolls the board sideways and its column up and down
 * (lib/dragAutoScroll, once per axis). The board starts a little in from the
 * left edge, where iOS and Android take a swipe as Back.
 */

import { Component, For, Show, createMemo, createSignal, onCleanup, onMount } from 'solid-js';
import { createStore, reconcile } from 'solid-js/store';
import type { BoardSession } from '../lib/board/session';
import {
  addCard, addColumn, columnMap, COLUMN_TITLE_MAX, CARD_TITLE_MAX, deleteColumn, moveCard, moveColumn,
  placeOf, readPeople, yText, type BoardView, type CardView, type Person,
} from '../lib/board/model';
import { dueState, formatDue, initialsOf, labelHue, listOfNames, progress } from '../lib/board/cardFace';
import { shownAs } from './boardPeople';
import { bindTextField } from '../lib/board/textBinding';
import { keyboardTarget, nearestSpan, slotAt } from '../lib/board/dropTarget';
import { motionAllowed } from '../lib/motion';
import { startEdgeAutoScroll, type EdgeAutoScroll } from '../lib/dragAutoScroll';
import { startPagedEdgeScroll } from '../lib/board/pagedScroll';
import { registerBackHandler } from '../lib/backHandlers';
import { confirmAction } from './ConfirmDialog';
import BoardCardDialog, { type BoardFile, type CardReminders } from './BoardCardDialog';
import { formatReminder } from '../lib/reminderSchedule';
import BoardMoveDialog from './BoardMoveDialog';
import { localeTag, t } from '../lib/i18n';

export interface BoardHandle {
  undo: () => void;
  redo: () => void;
  addColumn: () => void;
  /** Put the focus on the board (its first card, else its first button). */
  focusFirst: () => void;
}

interface Props {
  session: BoardSession;
  /** Shared with this person to view only: nothing here changes the board. */
  readOnly: boolean;
  /** The note's files, for cards to point at (none: no files section). */
  files?: () => BoardFile[];
  /** Reminders for cards' due dates: the note's owner's only. */
  reminders?: CardReminders;
  /** Someone was given a card here. */
  onAssigned?: (personId: string) => void;
  onOpenFile?: (id: string) => void;
  onReady?: (handle: BoardHandle) => void;
}

/** Hold this long to pick a card up on touch (as the grid's cards). */
const LONG_PRESS_MS = 350;
/** A finger that travels this far first is scrolling. */
const TOUCH_SLOP_SQ = 10 * 10;
/** A mouse that travels this far with the button down is dragging. */
const MOUSE_THRESHOLD_SQ = 5 * 5;


/**
 * Where the board's scroller stands with each column at its start, as a swipe
 * leaves it (scroll-snap-align: start, past the scroll padding), within its range.
 */
function columnStops(scroller: HTMLElement): number[] {
  const box = scroller.getBoundingClientRect();
  const pad = parseFloat(getComputedStyle(scroller).scrollPaddingLeft) || 0;
  const most = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
  const stops: number[] = [];
  for (const col of scroller.querySelectorAll<HTMLElement>('.board-column[data-column-id]')) {
    const at = Math.round(Math.min(most, Math.max(0, scroller.scrollLeft + col.getBoundingClientRect().left - box.left - pad)));
    if (stops[stops.length - 1] !== at) stops.push(at);
  }
  return stops;
}

let boardCount = 0;

const BoardEditor: Component<Props> = (props) => {
  const doc = props.session.doc;
  const uid = `board-${++boardCount}`;
  const hintId = `${uid}-hint`;
  const [view, setView] = createStore<BoardView>(structuredClone(props.session.view()));
  const [full, setFull] = createSignal(false);
  const [announcement, setAnnouncement] = createSignal('');
  /** The column whose "add card" field is open. */
  const [addingIn, setAddingIn] = createSignal<string | null>(null);
  /** The column whose actions menu is open. */
  const [menuFor, setMenuFor] = createSignal<string | null>(null);
  const [openCard, setOpenCard] = createSignal<string | null>(null);
  const [moving, setMoving] = createSignal<string | null>(null);
  /** The card being dragged, and where it would land. */
  const [dragging, setDragging] = createSignal<string | null>(null);
  const [dropAt, setDropAt] = createSignal<{ column: string; index: number } | null>(null);
  const [dragHeight, setDragHeight] = createSignal(0);
  /** The board's people, for the faces of cards given to them: a new value only when they change. */
  const [people, setPeopleShown] = createSignal(readPeople(props.session.doc), {
    equals: (a, b) => a.size === b.size && [...a].every(([id, p]) => JSON.stringify(b.get(id)) === JSON.stringify(p)),
  });
  /** Today, for due dates: moved on every minute and when the window comes back, never per keystroke. */
  const [now, setNow] = createSignal(new Date());
  let columnsEl: HTMLDivElement | undefined;
  let rootEl: HTMLDivElement | undefined;

  const refresh = () => setView(reconcile(structuredClone(props.session.view()), { key: 'id', merge: false }));
  onMount(() => {
    const off = props.session.onChange(() => {
      refresh();
      setPeopleShown(readPeople(doc));
      // Room again (cards went): the line goes.
      if (full() && !props.session.full()) setFull(false);
      // A card open here that someone deleted closes.
      const open = openCard();
      if (open && !placeOf(doc, open)) setOpenCard(null);
      const mover = moving();
      if (mover && !placeOf(doc, mover)) setMoving(null);
    });
    onCleanup(off);
    if (props.session.full()) setFull(true);
  });

  /**
   * One undo step per action: a card added, moved or deleted, a column moved.
   * (Typing in a field is grouped by the undo history's own pause.)
   */
  const act = (change: () => void) => {
    props.session.undo.stopCapturing();
    change();
    props.session.undo.stopCapturing();
  };

  /** May the board take more? Says so when it may not. */
  const room = (): boolean => {
    if (!props.session.full()) return true;
    setFull(true);
    return false;
  };

  const say = (words: string) => {
    // The same words twice are announced twice.
    setAnnouncement('');
    queueMicrotask(() => setAnnouncement(words));
  };

  const focusCard = (id: string) => {
    requestAnimationFrame(() => {
      rootEl?.querySelector<HTMLElement>(`.board-card[data-card-id="${id}"]`)?.focus();
    });
  };

  const columnTitle = (id: string) => {
    const col = view.columns.find(c => c.id === id);
    return col?.title || t('board.untitledColumn');
  };

  /** Move a card, and say where it went. */
  const moveTo = (cardId: string, column: string, index: number, refocus = true) => {
    act(() => moveCard(doc, cardId, column, index));
    const at = placeOf(doc, cardId);
    if (at) say(t('board.moved', { column: columnTitle(at.column), position: at.index + 1 }));
    if (refocus) focusCard(cardId);
  };

  const newColumn = () => {
    if (props.readOnly || !room()) return;
    let id = '';
    act(() => { id = addColumn(doc, ''); });
    requestAnimationFrame(() => {
      const input = rootEl?.querySelector<HTMLInputElement>(`.board-column[data-column-id="${id}"] .board-column-title`);
      input?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      input?.focus();
    });
  };

  onMount(() => props.onReady?.({
    undo: () => props.session.undo.undo(),
    redo: () => props.session.undo.redo(),
    addColumn: newColumn,
    focusFirst: () => {
      const first = rootEl?.querySelector<HTMLElement>('.board-card, .board-add-card, .board-add-column');
      first?.focus();
    },
  }));

  // Undo and redo for the board itself (a field's own typing has the field's).
  const onBoardKeyDown = (e: KeyboardEvent) => {
    if (props.readOnly || !(e.ctrlKey || e.metaKey)) return;
    const target = e.target as HTMLElement;
    if (target.closest('input, textarea, select')) return;
    const key = e.key.toLowerCase();
    if (key === 'z') {
      e.preventDefault();
      if (e.shiftKey) props.session.undo.redo(); else props.session.undo.undo();
    } else if (key === 'y') {
      e.preventDefault();
      props.session.undo.redo();
    }
  };

  // ── Columns ────────────────────────────────────────────────────────────

  const shiftColumn = (id: string, by: -1 | 1) => {
    const index = view.columns.findIndex(c => c.id === id);
    const to = index + by;
    if (index < 0 || to < 0 || to >= view.columns.length) return;
    act(() => moveColumn(doc, id, to));
    setMenuFor(null);
    requestAnimationFrame(() => {
      rootEl?.querySelector<HTMLElement>(`.board-column[data-column-id="${id}"] .board-column-menu-btn`)?.focus();
    });
  };

  const removeColumn = async (id: string) => {
    setMenuFor(null);
    const count = view.columns.find(c => c.id === id)?.cards.length ?? 0;
    const consequence = count > 0 ? t('board.deleteColumnDetail', { count }) : t('board.undoBringsBack');
    if (!(await confirmAction({
      message: t('board.deleteColumnQuestion'),
      detail: consequence,
      confirmLabel: t('board.deleteColumn'),
      destructive: true,
    }))) return;
    act(() => deleteColumn(doc, id));
  };

  // The open menu closes on Back (Android) and on a tap anywhere else.
  onMount(() => {
    const unregister = registerBackHandler(() => {
      if (menuFor() === null) return false;
      setMenuFor(null);
      return true;
    });
    onCleanup(unregister);
    const outside = (e: PointerEvent) => {
      if (menuFor() !== null && !(e.target as Element).closest?.('.board-column-menu-wrap')) setMenuFor(null);
    };
    document.addEventListener('pointerdown', outside, true);
    onCleanup(() => document.removeEventListener('pointerdown', outside, true));
  });

  // ── Adding a card ──────────────────────────────────────────────────────

  const addFromComposer = (columnId: string, field: HTMLTextAreaElement) => {
    const title = field.value.replace(/[\r\n]+/g, ' ').trim();
    if (!title) return;
    if (!room()) return;
    act(() => addCard(doc, columnId, title));
    field.value = '';
    requestAnimationFrame(() => {
      const list = rootEl?.querySelector<HTMLElement>(`.board-column[data-column-id="${columnId}"] .board-cards`);
      if (list) list.scrollTop = list.scrollHeight;
      field.focus();
    });
  };

  // ── Keyboard on a card ─────────────────────────────────────────────────

  const onCardKeyDown = (e: KeyboardEvent, card: CardView) => {
    const arrow = e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight';
    if (!arrow) return;
    const from = placeOf(doc, card.id);
    if (!from) return;
    const columns = view.columns.map(c => ({ id: c.id, count: c.cards.length }));
    if (e.altKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      if (props.readOnly) return;
      // Across: the slot among the other column's cards; within: among the others here.
      const to = keyboardTarget(columns, from, e.key as 'ArrowUp');
      if (to) moveTo(card.id, to.column, to.index);
      return;
    }
    if (e.ctrlKey || e.metaKey || e.shiftKey) return;
    // Plain arrows walk the board: up and down the column, across to the same height.
    e.preventDefault();
    const ci = view.columns.findIndex(c => c.id === from.column);
    let target: CardView | undefined;
    if (e.key === 'ArrowUp') target = view.columns[ci]?.cards[from.index - 1];
    else if (e.key === 'ArrowDown') target = view.columns[ci]?.cards[from.index + 1];
    else {
      for (let i = ci + (e.key === 'ArrowLeft' ? -1 : 1); i >= 0 && i < view.columns.length; i += e.key === 'ArrowLeft' ? -1 : 1) {
        const cards = view.columns[i].cards;
        if (cards.length) { target = cards[Math.min(from.index, cards.length - 1)]; break; }
      }
    }
    if (target) focusCard(target.id);
  };

  // ── Dragging a card ────────────────────────────────────────────────────

  let intent: { id: string; startX: number; startY: number; pointerId: number; pointerType: string } | null = null;
  let active = false;
  let pressTimer: ReturnType<typeof setTimeout> | null = null;
  let clone: HTMLElement | null = null;
  let grabX = 0;
  let grabY = 0;
  let lastX = 0;
  let lastY = 0;
  /** The pointer-up after a drag is not a click that opens the card. */
  let swallowClick = false;
  let across: EdgeAutoScroll | null = null;
  /** Whether `across` goes a column at a time (a phone), following the scroll it starts. */
  let paged = false;
  let down: EdgeAutoScroll | null = null;
  let downList: HTMLElement | null = null;
  const blockTouchScroll = (ev: TouchEvent) => ev.preventDefault();

  const listen = () => {
    document.addEventListener('pointermove', onPointerMove, { passive: false });
    document.addEventListener('pointerup', onPointerUp);
    document.addEventListener('pointercancel', onPointerCancel);
  };
  const unlisten = () => {
    document.removeEventListener('pointermove', onPointerMove);
    document.removeEventListener('pointerup', onPointerUp);
    document.removeEventListener('pointercancel', onPointerCancel);
    document.removeEventListener('touchmove', blockTouchScroll);
    document.removeEventListener('keydown', onDragKey, true);
  };

  const onCardPointerDown = (e: PointerEvent, id: string) => {
    if (props.readOnly || active) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    intent = { id, startX: e.clientX, startY: e.clientY, pointerId: e.pointerId, pointerType: e.pointerType };
    lastX = e.clientX;
    lastY = e.clientY;
    listen();
    if (e.pointerType !== 'mouse') {
      pressTimer = setTimeout(() => {
        pressTimer = null;
        if (!intent || active) return;
        // Held still: a pick-up, not a scroll. The board must not scroll under it now.
        document.addEventListener('touchmove', blockTouchScroll, { passive: false });
        navigator.vibrate?.(15);
        pickUp(lastX, lastY);
      }, LONG_PRESS_MS);
    }
  };

  const clearPress = () => {
    if (pressTimer !== null) { clearTimeout(pressTimer); pressTimer = null; }
  };

  const listOf = (columnId: string) =>
    rootEl?.querySelector<HTMLElement>(`.board-column[data-column-id="${columnId}"] .board-cards`) ?? null;

  const pickUp = (x: number, y: number) => {
    const id = intent?.id;
    const source = id ? rootEl?.querySelector<HTMLElement>(`.board-card[data-card-id="${id}"]`) : null;
    if (!id || !source || !columnsEl) { endDrag(); return; }
    const rect = source.getBoundingClientRect();
    grabX = x - rect.left;
    grabY = y - rect.top;
    const c = source.cloneNode(true) as HTMLElement;
    // A picture of the card, not a second one: out of the tab order and the accessibility tree.
    c.setAttribute('aria-hidden', 'true');
    c.setAttribute('inert', '');
    c.classList.add('board-card-drag-clone');
    c.style.position = 'fixed';
    c.style.left = `${rect.left}px`;
    c.style.top = `${rect.top}px`;
    c.style.width = `${rect.width}px`;
    c.style.margin = '0';
    c.style.pointerEvents = 'none';
    c.style.zIndex = '10000';
    document.body.appendChild(c);
    clone = c;
    active = true;
    setDragHeight(rect.height);
    setDragging(id);
    setDropAt(placeOf(doc, id));
    document.body.classList.add('board-dragging');
    document.addEventListener('keydown', onDragKey, true);
    // Snapping fights a scroll the drag makes.
    columnsEl.style.scrollSnapType = 'none';
    const scroller = columnsEl;
    const sides = () => {
      const r = scroller.getBoundingClientRect();
      return { left: Math.max(r.left, 0), right: Math.min(r.right, window.innerWidth) };
    };
    const first = scroller.querySelector<HTMLElement>('.board-column[data-column-id]');
    // One column to a screen (a phone): a column at a time, as a swipe goes there.
    paged = !!first && first.getBoundingClientRect().width > scroller.clientWidth / 2;
    if (paged) {
      across = startPagedEdgeScroll({
        stops: () => columnStops(scroller),
        position: () => scroller.scrollLeft,
        go: (to) => scroller.scrollTo({ left: to, behavior: motionAllowed() ? 'smooth' : 'auto' }),
        bounds: sides,
        startX: x,
      });
      scroller.addEventListener('scroll', followScroll, { passive: true });
    } else {
      across = startEdgeAutoScroll({
        // The same edge scrolling as the grid's, turned on its side.
        scroller: {
          get scrollTop() { return scroller.scrollLeft; },
          set scrollTop(v: number) { scroller.scrollLeft = v; },
        },
        bounds: () => {
          const s = sides();
          return { top: s.left, bottom: s.right };
        },
        startY: x,
        onScroll: () => { if (active) retarget(lastX, lastY); },
      });
    }
    retarget(x, y);
  };

  /** The board brought in a column under a held card: the card would land there now. */
  const followScroll = () => { if (active) retarget(lastX, lastY); };

  /** Where the card would land with the pointer at (x, y), and the column list that scrolls under it. */
  const retarget = (x: number, y: number) => {
    if (!columnsEl) return;
    const columns = [...columnsEl.querySelectorAll<HTMLElement>('.board-column[data-column-id]')];
    const ci = nearestSpan(x, columns.map(el => {
      const r = el.getBoundingClientRect();
      return { start: r.left, end: r.right };
    }));
    if (ci < 0) return;
    const columnId = columns[ci].dataset.columnId!;
    const list = columns[ci].querySelector<HTMLElement>('.board-cards');
    const others = list
      ? [...list.querySelectorAll<HTMLElement>('.board-card[data-card-id]')].filter(el => el.dataset.cardId !== dragging())
      : [];
    const index = slotAt(y, others.map(el => {
      const r = el.getBoundingClientRect();
      return { start: r.top, end: r.bottom };
    }));
    const now = dropAt();
    if (!now || now.column !== columnId || now.index !== index) setDropAt({ column: columnId, index });
    if (list && list !== downList) {
      down?.stop();
      downList = list;
      down = startEdgeAutoScroll({
        scroller: list,
        bounds: () => {
          const r = list.getBoundingClientRect();
          return { top: Math.max(r.top, 0), bottom: Math.min(r.bottom, window.innerHeight) };
        },
        startY: y,
        onScroll: () => { if (active) retarget(lastX, lastY); },
      });
    }
  };

  const onPointerMove = (e: PointerEvent) => {
    if (!intent || e.pointerId !== intent.pointerId) return;
    lastX = e.clientX;
    lastY = e.clientY;
    if (!active) {
      const dx = e.clientX - intent.startX;
      const dy = e.clientY - intent.startY;
      if (intent.pointerType === 'mouse') {
        if (dx * dx + dy * dy > MOUSE_THRESHOLD_SQ) pickUp(e.clientX, e.clientY);
      } else if (dx * dx + dy * dy > TOUCH_SLOP_SQ) {
        // Moved before the hold: a scroll. Let it be one.
        clearPress();
        intent = null;
        unlisten();
      }
      return;
    }
    e.preventDefault();
    if (clone) {
      clone.style.left = `${e.clientX - grabX}px`;
      clone.style.top = `${e.clientY - grabY}px`;
    }
    across?.move(e.clientX);
    down?.move(e.clientY);
    retarget(e.clientX, e.clientY);
  };

  const onPointerUp = (e: PointerEvent) => {
    if (!intent || e.pointerId !== intent.pointerId) return;
    const id = intent.id;
    const target = dropAt();
    const wasActive = active;
    endDrag();
    if (wasActive) {
      swallowClick = true;
      setTimeout(() => { swallowClick = false; }, 0);
      if (target) moveTo(id, target.column, target.index);
    }
  };

  const onPointerCancel = (e: PointerEvent) => {
    if (!intent || e.pointerId !== intent.pointerId) return;
    endDrag();
  };

  /** Escape puts the card back where it was. */
  const onDragKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !active) return;
    e.preventDefault();
    e.stopPropagation();
    endDrag();
  };

  const endDrag = () => {
    clearPress();
    unlisten();
    across?.stop();
    down?.stop();
    if (paged) columnsEl?.removeEventListener('scroll', followScroll);
    paged = false;
    across = null;
    down = null;
    downList = null;
    clone?.remove();
    clone = null;
    intent = null;
    active = false;
    document.body.classList.remove('board-dragging');
    if (columnsEl) columnsEl.style.scrollSnapType = '';
    setDragging(null);
    setDropAt(null);
  };
  onCleanup(endDrag);

  /**
   * Where a dragged card would land in a column: the id of the card the gap
   * goes before (counting the column's cards without the dragged one, as a
   * drop index does), '' for the end, null when not here.
   */
  const gapIn = (columnId: string, cards: CardView[]): string | null => {
    const at = dropAt();
    const held = dragging();
    if (!at || held === null || at.column !== columnId) return null;
    const others = cards.filter(c => c.id !== held);
    return others[at.index]?.id ?? '';
  };

  // ── Drawing ────────────────────────────────────────────────────────────

  const ColumnTitle: Component<{ id: string }> = (p) => {
    let input: HTMLInputElement | undefined;
    onMount(() => {
      const text = yText(columnMap(doc, p.id), 'title');
      if (!input || !text) return;
      onCleanup(bindTextField(input, text, {
        oneLine: true,
        mayGrow: room,
      }));
    });
    return (
      <input
        ref={input}
        class="board-column-title"
        maxLength={COLUMN_TITLE_MAX}
        placeholder={t('board.columnName')}
        aria-label={t('board.columnName')}
        readOnly={props.readOnly}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); (e.currentTarget as HTMLInputElement).blur(); } }}
      />
    );
  };

  onMount(() => {
    const wake = () => { if (document.visibilityState === 'visible') setNow(new Date()); };
    document.addEventListener('visibilitychange', wake);
    const tick = setInterval(() => setNow(new Date()), 60_000);
    onCleanup(() => {
      document.removeEventListener('visibilitychange', wake);
      clearInterval(tick);
    });
  });

  /** A card's marks under its title: labels, due date, checklist, details, files and people. */
  const CardMarks: Component<{ card: CardView }> = (p) => {
    const items = () => progress(p.card.items);
    const allDone = () => items().total > 0 && items().done === items().total;
    const named = () => p.card.assignees.map(id => people().get(id)).filter((x): x is Person => !!x).map(shownAs);
    /** When this person's reminder for the card fires (only the owner has one). */
    const remindsAt = () => props.reminders?.when(p.card.reminder) ?? null;
    return (
      <Show when={p.card.labels.length || p.card.due || items().total || p.card.text.trim() || p.card.attachments.length || named().length || remindsAt()}>
        <span class="board-card-marks">
          <For each={p.card.labels.slice(0, 3)}>
            {(label) => <span class="board-card-label" style={{ '--label-hue': String(labelHue(label)) }}>{label}</span>}
          </For>
          <Show when={p.card.due}>
            {(due) => (
              <span class={`board-card-due ${dueState(due(), now(), allDone())}`} title={t('board.dueOn', { date: formatDue(due(), localeTag(), now()) })}>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
                <span class="board-sr-only">{t('board.dueOn', { date: formatDue(due(), localeTag(), now()) })}</span>
                <span aria-hidden="true">{formatDue(due(), localeTag(), now())}</span>
              </span>
            )}
          </Show>
          <Show when={remindsAt()}>
            {(at) => (
              <span class="board-card-icon" title={t('noteModal.reminderAt', { when: formatReminder(at()) })}>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 2a7 7 0 0 1 7 7c0 2.6.8 5.1 2.3 7.3.4.6-.1 1.4-.9 1.4H3.6c-.8 0-1.3-.8-.9-1.4C4.2 14.1 5 11.6 5 9a7 7 0 0 1 7-7z"/><path d="M9 21a3 3 0 0 0 6 0"/></svg>
                <span class="board-sr-only">{t('noteModal.reminderAt', { when: formatReminder(at()) })}</span>
              </span>
            )}
          </Show>
          <Show when={items().total > 0}>
            <span class="board-card-items" classList={{ done: allDone() }} title={t('board.itemsDone', { done: items().done, count: items().total })}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>
              <span class="board-sr-only">{t('board.itemsDone', { done: items().done, count: items().total })}</span>
              <span aria-hidden="true">{items().done}/{items().total}</span>
            </span>
          </Show>
          <Show when={p.card.text.trim()}>
            <span class="board-card-icon" title={t('board.cardDetails')}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><line x1="4" y1="7" x2="20" y2="7"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="17" x2="14" y2="17"/></svg>
            </span>
          </Show>
          <Show when={p.card.attachments.length > 0}>
            <span class="board-card-icon" title={t('board.files')}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>
              <span aria-hidden="true">{p.card.attachments.length}</span>
            </span>
          </Show>
          <Show when={named().length > 0}>
            <span class="board-card-people" title={t('board.assignedToNames', { names: listOfNames(named(), localeTag()) })}>
              <span class="board-sr-only">{t('board.assignedToNames', { names: listOfNames(named(), localeTag()) })}</span>
              <For each={named().slice(0, 3)}>{(name) => <span class="board-avatar" aria-hidden="true">{initialsOf(name)}</span>}</For>
            </span>
          </Show>
        </span>
      </Show>
    );
  };

  const CardFace: Component<{ card: CardView }> = (p) => (
    <li class="board-card-item" classList={{ 'is-dragging': dragging() === p.card.id }}>
      <button
        class="board-card"
        data-card-id={p.card.id}
        aria-describedby={props.readOnly ? undefined : hintId}
        aria-keyshortcuts={props.readOnly ? undefined : 'Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight'}
        onPointerDown={(e) => onCardPointerDown(e, p.card.id)}
        onContextMenu={(e) => { if (intent) e.preventDefault(); }}
        onClick={() => { if (!swallowClick) setOpenCard(p.card.id); }}
        onKeyDown={(e) => onCardKeyDown(e, p.card)}
      >
        <span class="board-card-title" classList={{ untitled: !p.card.title.trim() }}>
          {p.card.title.trim() || t('board.untitledCard')}
        </span>
        <CardMarks card={p.card} />
      </button>
    </li>
  );

  const Placeholder = () => (
    <li class="board-drop-placeholder" aria-hidden="true" style={{ height: `${dragHeight()}px` }} />
  );

  const ColumnCards: Component<{ id: string; cards: CardView[] }> = (p) => {
    // Once per drag step for the column, not once per card.
    const gap = createMemo(() => gapIn(p.id, p.cards));
    return (
      <ul class="board-cards">
        <For each={p.cards}>
          {(card) => (
            <>
              <Show when={gap() === card.id}>
                <Placeholder />
              </Show>
              <CardFace card={card} />
            </>
          )}
        </For>
        <Show when={gap() === ''}>
          <Placeholder />
        </Show>
      </ul>
    );
  };

  return (
    <div
      ref={rootEl}
      class="board"
      classList={{ 'board-readonly': props.readOnly }}
      role="region"
      aria-label={t('board.board')}
      onKeyDown={onBoardKeyDown}
    >
      <Show when={full()}>
        <p class="board-full" role="status">{t('board.full')}</p>
      </Show>
      <p id={hintId} class="board-sr-only">{t('board.moveHint')}</p>
      <div class="board-columns" ref={columnsEl}>
        <For each={view.columns}>
          {(col, index) => (
            <section class="board-column" data-column-id={col.id} aria-label={col.title || t('board.untitledColumn')}>
              <header class="board-column-header">
                <ColumnTitle id={col.id} />
                <span class="board-column-count" aria-hidden="true">{col.cards.length}</span>
                <Show when={!props.readOnly}>
                  <div class="board-column-menu-wrap">
                    <button
                      class="board-column-menu-btn"
                      aria-label={t('board.columnActions')}
                      title={t('board.columnActions')}
                      aria-haspopup="menu"
                      aria-expanded={menuFor() === col.id}
                      onClick={() => setMenuFor(m => (m === col.id ? null : col.id))}
                    >
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>
                    </button>
                    <Show when={menuFor() === col.id}>
                      <div
                        class="board-menu"
                        role="menu"
                        ref={(el) => queueMicrotask(() => el.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])')?.focus())}
                        // A listener of its own, not Solid's (which sits on the document): its
                        // stopPropagation keeps Escape from the note window, which closes on it.
                        on:keydown={(e: KeyboardEvent & { currentTarget: HTMLDivElement }) => {
                          if (e.key === 'Escape') {
                            e.preventDefault();
                            e.stopPropagation();
                            setMenuFor(null);
                            (e.currentTarget.parentElement?.querySelector('.board-column-menu-btn') as HTMLElement | null)?.focus();
                          } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                            e.preventDefault();
                            const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])')];
                            const at = items.indexOf(document.activeElement as HTMLElement);
                            items[(at + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
                          }
                        }}
                      >
                        <button role="menuitem" class="board-menu-item" disabled={index() === 0} onClick={() => shiftColumn(col.id, -1)}>{t('board.moveLeft')}</button>
                        <button role="menuitem" class="board-menu-item" disabled={index() === view.columns.length - 1} onClick={() => shiftColumn(col.id, 1)}>{t('board.moveRight')}</button>
                        <button role="menuitem" class="board-menu-item danger" onClick={() => void removeColumn(col.id)}>{t('board.deleteColumn')}</button>
                      </div>
                    </Show>
                  </div>
                </Show>
              </header>
              <ColumnCards id={col.id} cards={col.cards} />
              <Show when={!props.readOnly}>
                <Show
                  when={addingIn() === col.id}
                  fallback={
                    <button class="board-add-card" onClick={() => { if (room()) setAddingIn(col.id); }}>
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
                      <span>{t('board.addCard')}</span>
                    </button>
                  }
                >
                  <div class="board-card-composer">
                    <textarea
                      ref={(el) => queueMicrotask(() => el.focus())}
                      rows={2}
                      maxLength={CARD_TITLE_MAX}
                      placeholder={t('board.cardTitle')}
                      aria-label={t('board.cardTitle')}
                      // Its own listener, as the menu's: Escape closes this field, not the note.
                      on:keydown={(e: KeyboardEvent & { currentTarget: HTMLTextAreaElement }) => {
                        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
                          e.preventDefault();
                          addFromComposer(col.id, e.currentTarget);
                        } else if (e.key === 'Escape') {
                          e.preventDefault();
                          e.stopPropagation();
                          setAddingIn(null);
                        }
                      }}
                    />
                    <div class="board-card-composer-actions">
                      <button
                        class="btn btn-sm"
                        onPointerDown={(e) => e.preventDefault()}
                        onClick={(e) => {
                          const field = (e.currentTarget.closest('.board-card-composer') as HTMLElement).querySelector('textarea')!;
                          addFromComposer(col.id, field);
                        }}
                      >{t('board.addCard')}</button>
                      <button class="btn-icon" aria-label={t('common.cancel')} title={t('common.cancel')} onClick={() => setAddingIn(null)}>
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>
                      </button>
                    </div>
                  </div>
                </Show>
              </Show>
            </section>
          )}
        </For>
        <Show when={view.loose.length > 0}>
          <section class="board-column" aria-label={t('board.untitledColumn')}>
            <ul class="board-cards">
              <For each={view.loose}>{(card) => <CardFace card={card} />}</For>
            </ul>
          </section>
        </Show>
        <Show when={!props.readOnly}>
          <button class="board-add-column" onClick={newColumn}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
            <span>{t('board.addColumn')}</span>
          </button>
        </Show>
      </div>
      <div class="board-sr-only" aria-live="polite">{announcement()}</div>

      <Show when={openCard()}>
        {(id) => (
          <BoardCardDialog
            session={props.session}
            cardId={id()}
            readOnly={props.readOnly}
            room={room}
            files={props.files ?? (() => [])}
            reminders={props.reminders}
            onAssigned={props.onAssigned}
            onOpenFile={(fileId) => props.onOpenFile?.(fileId)}
            onClose={() => { const was = id(); setOpenCard(null); focusCard(was); }}
            onMove={() => { setMoving(id()); setOpenCard(null); }}
          />
        )}
      </Show>
      <Show when={moving()}>
        {(id) => (
          <BoardMoveDialog
            session={props.session}
            cardId={id()}
            onMove={(column, index) => { const card = id(); setMoving(null); moveTo(card, column, index); }}
            onClose={() => { const card = id(); setMoving(null); focusCard(card); }}
          />
        )}
      </Show>
    </div>
  );
};

export default BoardEditor;
