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
 * A board: the note kind with columns of cards (note_type "board").
 *
 * The board is a Yjs document. Its state (`Y.encodeStateAsUpdate`, base64) is
 * the note's `board_state`, inside the note's encrypted JSON like every other
 * field, and it is the one thing a board is read from. `body` is written from
 * it at every save (`boardMarkdown`), for search, the grid card, the widgets
 * and older apps, which show a board as that text. A board that has no state
 * (one an older app wrote, or a copy that lost it) is read from its `body`
 * (`rebuildFromMarkdown`).
 *
 * Because the state is a CRDT, two saves of one board never conflict: a save
 * that the server refuses as stale (409) takes the server's state in and is
 * sent again, and live editing sends the same updates through the collab relay
 * (lib/collab). Nothing here ever makes a conflict copy.
 *
 * Its shape:
 *
 *   columns: Y.Map  id -> Y.Map { title: Y.Text, pos }
 *   cards:   Y.Map  id -> Y.Map { at: { column, pos }, title: Y.Text,
 *                                 text: Y.Text, items, labels, assignees,
 *                                 attachments, due? }
 *   meta:    Y.Map  { schema, people: Y.Map, labels: Y.Map }
 *
 * - Everything has an id and lives in a map keyed by it. Order is a fractional
 *   key (lib/board/position), never an array index: a move writes one value,
 *   so two people moving cards at once cannot duplicate or lose one, which a
 *   delete-and-insert in a Y.Array does.
 * - A card's column and position are one value (`at`). Two moves of the same
 *   card at once settle on one of them whole, never the column of one and the
 *   position of the other.
 * - Every text is a Y.Text, so two people typing in one card both keep their
 *   words, and a run of typing costs one item in the state, not one per key.
 * - A card's nested maps (items, labels, assignees, attachments) are made with the card.
 *   Made later, two devices could each make one at the same moment, and one
 *   map, with what was put in it, would lose to the other.
 */

import * as Y from 'yjs';
import { blake3 } from '@noble/hashes/blake3';
import { bySpot, DIGITS, isKey, keyBetween, spreadKeys } from './position';
import { boardMarkdown, clip, oneLine, parseMarkdown, type BoardSpec, type CardSpec } from './markdown';

export { boardMarkdown, parseMarkdown, type BoardSpec, type CardSpec };

/** The origin of every change this device's board makes (UndoManager tracks it). */
export const LOCAL = 'board-local';
/**
 * The origin of what this device writes for the board rather than for the
 * person: the owner's people list, a card's reminder. Saved, never undone (an
 * undo would leave a reminder on the server that no card names).
 */
export const AUTO = 'board-auto';

export const SCHEMA = 1;

/**
 * The most a board's state may hold, encoded. The collab relay sends a whole
 * board as one frame when someone joins, and refuses frames over 2 MiB (its
 * limit), so a board stays well under that, with room for the frame's own
 * bytes and for edits made on two devices at once.
 */
export const BOARD_MAX_BYTES = 1024 * 1024;
/** A card's or a column's words, at most. */
export const COLUMN_TITLE_MAX = 200;
export const CARD_TITLE_MAX = 500;
export const CARD_TEXT_MAX = 10_000;
export const ITEM_TEXT_MAX = 500;
export const LABEL_MAX = 50;

export interface ItemView { id: string; text: string; done: boolean; pos: string }

export interface CardView {
  id: string;
  /** The column the card is shown in (a card whose column is gone shows in the first). */
  column: string;
  pos: string;
  title: string;
  text: string;
  items: ItemView[];
  labels: string[];
  /** "YYYY-MM-DD", or a full ISO time; null when none. */
  due: string | null;
  /** Account ids, from the board's people (readPeople). */
  assignees: string[];
  /** The note's attachments this card points at, by attachment id. */
  attachments: string[];
  /** The id of the owner's reminder for the card's due date (lib/board/cardReminder); null when none. */
  reminder: string | null;
}

export interface ColumnView { id: string; title: string; pos: string; cards: CardView[] }

export interface BoardView {
  columns: ColumnView[];
  /** Cards with no column to show in, because the board has none. */
  loose: CardView[];
  /** Every card, counted once. */
  cardCount: number;
}

/**
 * Someone a card can be given to: the note's owner or one of the people it is
 * shared with. Written by the owner's device, which is the one that knows who
 * that is; `current` is false for someone no longer in the note (kept, so a
 * card given to them still names them).
 */
/**
 * Someone in the note, as the board knows them (lib/board/people). Never an
 * address. `name` is what they call themselves, written by their own device
 * ('' until then); `n` their number in the note, for a label while they have
 * no name (the owner is 1).
 */
export interface Person { name: string; current: boolean; owner?: boolean; n?: number }

/** The note's owner, in every board. Everyone else is their share (lib/board/people sharePerson). */
export const OWNER_PERSON = 'owner';

/** A person as older boards kept them: their address made into an id, with the address. */
const LEGACY_PERSON = /^p[0-9a-f]{20}$/;

// ─── Roots ───────────────────────────────────────────────────────────────────

const columnsOf = (doc: Y.Doc) => doc.getMap<unknown>('columns');
const cardsOf = (doc: Y.Doc) => doc.getMap<unknown>('cards');
const metaOf = (doc: Y.Doc) => doc.getMap<unknown>('meta');

function asMap(v: unknown): Y.Map<unknown> | null {
  return v instanceof Y.Map ? v : null;
}

function textOf(v: unknown): string {
  if (v instanceof Y.Text) return v.toString();
  return typeof v === 'string' ? v : '';
}

/** The Y.Text a field holds, or null when it holds none (a board from elsewhere). */
export function yText(parent: Y.Map<unknown> | null, field: string): Y.Text | null {
  const v = parent?.get(field);
  return v instanceof Y.Text ? v : null;
}

export function columnMap(doc: Y.Doc, id: string): Y.Map<unknown> | null {
  return asMap(columnsOf(doc).get(id));
}

export function cardMap(doc: Y.Doc, id: string): Y.Map<unknown> | null {
  return asMap(cardsOf(doc).get(id));
}

export function itemMap(doc: Y.Doc, cardId: string, itemId: string): Y.Map<unknown> | null {
  return asMap(asMap(cardMap(doc, cardId)?.get('items'))?.get(itemId));
}

// ─── Ids ─────────────────────────────────────────────────────────────────────

const ID_LENGTH = 12;

function idFromBytes(bytes: Uint8Array): string {
  let id = '';
  for (let i = 0; i < ID_LENGTH; i++) id += DIGITS[bytes[i] % DIGITS.length];
  return id;
}

/** A fresh random id for a column, card or item. */
export function newId(): string {
  const bytes = new Uint8Array(ID_LENGTH);
  crypto.getRandomValues(bytes);
  return idFromBytes(bytes);
}

const isId = (id: unknown): id is string => typeof id === 'string' && id.length > 0 && id.length <= 64;

// ─── Reading ─────────────────────────────────────────────────────────────────

function readAt(card: Y.Map<unknown>): { column: string; pos: string } {
  const at = card.get('at') as { column?: unknown; pos?: unknown } | undefined;
  const column = at && isId(at.column) ? at.column : '';
  const pos = at && typeof at.pos === 'string' ? at.pos : '';
  return { column, pos };
}

function readItems(card: Y.Map<unknown>): ItemView[] {
  const items = asMap(card.get('items'));
  if (!items) return [];
  const out: ItemView[] = [];
  for (const [id, v] of items.entries()) {
    const item = asMap(v);
    if (!item) continue;
    out.push({ id, text: textOf(item.get('text')), done: item.get('done') === true, pos: String(item.get('pos') ?? '') });
  }
  return out.sort(bySpot);
}

function keysOn(v: unknown): string[] {
  const map = asMap(v);
  if (!map) return [];
  return [...map.entries()].filter(([, on]) => on === true).map(([k]) => k).sort();
}

function readCard(id: string, card: Y.Map<unknown>, column: string): CardView {
  const due = card.get('due');
  return {
    id,
    column,
    pos: readAt(card).pos,
    title: textOf(card.get('title')),
    text: textOf(card.get('text')),
    items: readItems(card),
    labels: keysOn(card.get('labels')),
    due: typeof due === 'string' && due ? due : null,
    assignees: keysOn(card.get('assignees')),
    attachments: keysOn(card.get('attachments')),
    reminder: isId(card.get('reminder')) ? card.get('reminder') as string : null,
  };
}

/** The columns in order, without their cards. */
export function orderedColumns(doc: Y.Doc): { id: string; title: string; pos: string }[] {
  const out: { id: string; title: string; pos: string }[] = [];
  for (const [id, v] of columnsOf(doc).entries()) {
    const col = asMap(v);
    if (!col) continue;
    const pos = col.get('pos');
    out.push({ id, title: textOf(col.get('title')), pos: typeof pos === 'string' ? pos : '' });
  }
  return out.sort(bySpot);
}

/** The whole board as it is shown: columns in order, each with its cards in order. */
export function readBoard(doc: Y.Doc): BoardView {
  const columns: ColumnView[] = orderedColumns(doc).map(c => ({ ...c, cards: [] }));
  const byId = new Map(columns.map(c => [c.id, c]));
  const loose: CardView[] = [];
  let cardCount = 0;
  for (const [id, v] of cardsOf(doc).entries()) {
    const card = asMap(v);
    if (!card) continue;
    cardCount++;
    const { column } = readAt(card);
    // A card whose column was deleted while it was being moved there shows in
    // the first column, so nothing on the board is ever out of sight.
    const home = byId.get(column) ?? columns[0];
    if (home) home.cards.push(readCard(id, card, home.id));
    else loose.push(readCard(id, card, ''));
  }
  for (const c of columns) c.cards.sort(bySpot);
  loose.sort(bySpot);
  return { columns, loose, cardCount };
}

/** The cards shown in a column, in order (the first column's include those with no column). */
export function cardsIn(doc: Y.Doc, columnId: string): CardView[] {
  return readBoard(doc).columns.find(c => c.id === columnId)?.cards ?? [];
}

export function readPeople(doc: Y.Doc): Map<string, Person> {
  const out = new Map<string, Person>();
  const people = asMap(metaOf(doc).get('people'));
  if (!people) return out;
  for (const [id, v] of people.entries()) {
    // An older board's entry holds an address: never read, until the owner's device renames it.
    if (LEGACY_PERSON.test(id)) continue;
    const p = personFields(v);
    if (!p) continue;
    out.set(id, {
      name: typeof p.name === 'string' ? p.name : '',
      current: p.current !== false,
      ...(p.owner === true ? { owner: true } : {}),
      ...(typeof p.n === 'number' && Number.isInteger(p.n) && p.n > 0 ? { n: p.n } : {}),
    });
  }
  return out;
}

type PersonFields = { name?: unknown; current?: unknown; owner?: unknown; n?: unknown; email?: unknown };

/** A person's fields: a map of their own (each written apart: a name by them, the rest by the owner), or older, one value. */
function personFields(v: unknown): PersonFields | null {
  if (v instanceof Y.Map) return Object.fromEntries(v.entries()) as PersonFields;
  return v && typeof v === 'object' ? v as PersonFields : null;
}

/** Tests only: all the board holds about people, as plain data. */
export function metaPeopleForTests(doc: Y.Doc): unknown {
  return asMap(metaOf(doc).get('people'))?.toJSON() ?? null;
}

// ─── Writing ─────────────────────────────────────────────────────────────────

/** The one edit that turns `old` into `value`: the common start and end kept. */
export function diffRange(old: string, value: string): { start: number; removed: number; added: string } {
  let start = 0;
  while (start < old.length && start < value.length && old[start] === value[start]) start++;
  let end = 0;
  while (end < old.length - start && end < value.length - start
    && old[old.length - 1 - end] === value[value.length - 1 - end]) end++;
  return { start, removed: old.length - start - end, added: value.slice(start, value.length - end) };
}

/** Change a Y.Text to `value` by the one edit between them. */
export function setText(text: Y.Text, value: string): void {
  const { start, removed, added } = diffRange(text.toString(), value);
  if (removed === 0 && !added) return;
  const edit = () => {
    if (removed > 0) text.delete(start, removed);
    if (added) text.insert(start, added);
  };
  // One change, not two: a reader sees the text go from one to the other.
  if (text.doc) text.doc.transact(edit, LOCAL);
  else edit();
}

/**
 * The key for a newcomer at `index` among `siblings` (in order, without it).
 * When the gap has no key strictly inside it (two siblings share one), every
 * sibling gets a new key (`respace`) and the newcomer its slot among them.
 */
function placeAmong(
  siblings: { id: string; pos: string }[],
  index: number,
  respace: (id: string, pos: string) => void,
): string {
  const at = Math.max(0, Math.min(index, siblings.length));
  const key = keyBetween(siblings[at - 1]?.pos ?? null, siblings[at]?.pos ?? null);
  if (key !== null) return key;
  const keys = spreadKeys(siblings.length + 1);
  siblings.forEach((s, i) => {
    const k = keys[i < at ? i : i + 1];
    if (s.pos !== k) respace(s.id, k);
  });
  return keys[at];
}

function setCardAt(doc: Y.Doc, cardId: string, column: string, pos: string): void {
  const card = cardMap(doc, cardId);
  if (!card) return;
  const now = card.get('at') as { column?: unknown; pos?: unknown } | undefined;
  if (now && now.column === column && now.pos === pos) return;
  card.set('at', { column, pos });
}

function writeCard(
  doc: Y.Doc,
  id: string,
  column: string,
  pos: string,
  spec: CardSpec,
  ids: () => string,
): void {
  const card = new Y.Map<unknown>();
  cardsOf(doc).set(id, card);
  card.set('at', { column, pos });
  card.set('title', new Y.Text(clip(spec.title, CARD_TITLE_MAX)));
  card.set('text', new Y.Text(clip(spec.text ?? '', CARD_TEXT_MAX)));
  const items = new Y.Map<unknown>();
  card.set('items', items);
  const itemKeys = spreadKeys(spec.items?.length ?? 0);
  (spec.items ?? []).forEach((it, i) => {
    const item = new Y.Map<unknown>();
    items.set(ids(), item);
    item.set('text', new Y.Text(clip(it.text, ITEM_TEXT_MAX)));
    item.set('done', it.done);
    item.set('pos', itemKeys[i]);
  });
  const labels = new Y.Map<unknown>();
  card.set('labels', labels);
  for (const label of spec.labels ?? []) {
    const l = cleanLabel(label);
    if (l) labels.set(l, true);
  }
  card.set('assignees', new Y.Map<unknown>());
  const attachments = new Y.Map<unknown>();
  card.set('attachments', attachments);
  for (const id of spec.attachments ?? []) if (isId(id)) attachments.set(id, true);
  if (spec.due) card.set('due', spec.due);
}

function writeColumn(doc: Y.Doc, id: string, title: string, pos: string): void {
  const col = new Y.Map<unknown>();
  columnsOf(doc).set(id, col);
  col.set('title', new Y.Text(clip(oneLine(title), COLUMN_TITLE_MAX)));
  col.set('pos', pos);
}

function ensureMeta(doc: Y.Doc): void {
  const meta = metaOf(doc);
  if (meta.get('schema') !== SCHEMA) meta.set('schema', SCHEMA);
  if (!asMap(meta.get('people'))) meta.set('people', new Y.Map<unknown>());
  if (!asMap(meta.get('labels'))) meta.set('labels', new Y.Map<unknown>());
}

export function addColumn(doc: Y.Doc, title: string, index?: number): string {
  const id = newId();
  doc.transact(() => {
    const siblings = orderedColumns(doc);
    const pos = placeAmong(siblings, index ?? siblings.length, (cid, p) => columnMap(doc, cid)?.set('pos', p));
    writeColumn(doc, id, title, pos);
  }, LOCAL);
  return id;
}

/** Move a column to `index` among the others. */
export function moveColumn(doc: Y.Doc, id: string, index: number): void {
  const col = columnMap(doc, id);
  if (!col) return;
  const order = orderedColumns(doc);
  if (order.findIndex(c => c.id === id) === Math.max(0, Math.min(index, order.length - 1))) return;
  doc.transact(() => {
    const siblings = orderedColumns(doc).filter(c => c.id !== id);
    const pos = placeAmong(siblings, index, (cid, p) => columnMap(doc, cid)?.set('pos', p));
    if (col.get('pos') !== pos) col.set('pos', pos);
  }, LOCAL);
}

/** Delete a column and every card shown in it. */
export function deleteColumn(doc: Y.Doc, id: string): void {
  doc.transact(() => {
    for (const card of cardsIn(doc, id)) cardsOf(doc).delete(card.id);
    columnsOf(doc).delete(id);
  }, LOCAL);
}

export function addCard(doc: Y.Doc, columnId: string, title: string, index?: number): string {
  const id = newId();
  doc.transact(() => {
    const siblings = cardsIn(doc, columnId);
    const pos = placeAmong(siblings, index ?? siblings.length, (cid, p) => setCardAt(doc, cid, columnId, p));
    writeCard(doc, id, columnId, pos, { title }, newId);
  }, LOCAL);
  return id;
}

/** Move a card to `index` among the other cards of `columnId`. */
export function moveCard(doc: Y.Doc, cardId: string, columnId: string, index: number): void {
  if (!cardMap(doc, cardId) || !columnMap(doc, columnId)) return;
  // Put back where it is: nothing to write (a new key would still be a change).
  const now = placeOf(doc, cardId);
  const count = cardsIn(doc, columnId).filter(c => c.id !== cardId).length;
  if (now && now.column === columnId && now.index === Math.max(0, Math.min(index, count))) return;
  doc.transact(() => {
    const siblings = cardsIn(doc, columnId).filter(c => c.id !== cardId);
    const pos = placeAmong(siblings, index, (cid, p) => setCardAt(doc, cid, columnId, p));
    setCardAt(doc, cardId, columnId, pos);
  }, LOCAL);
}

export function deleteCard(doc: Y.Doc, cardId: string): void {
  doc.transact(() => cardsOf(doc).delete(cardId), LOCAL);
}

/** Where a card is shown: its column and its index there; null when it is not on the board. */
export function placeOf(doc: Y.Doc, cardId: string): { column: string; index: number } | null {
  for (const col of readBoard(doc).columns) {
    const index = col.cards.findIndex(c => c.id === cardId);
    if (index >= 0) return { column: col.id, index };
  }
  return null;
}

// ─── Checklist items, labels, dates, people ──────────────────────────────────

function itemsOf(doc: Y.Doc, cardId: string): Y.Map<unknown> | null {
  return partOf(doc, cardId, 'items');
}

export function addItem(doc: Y.Doc, cardId: string, text: string, index?: number): string | null {
  const items = itemsOf(doc, cardId);
  if (!items) return null;
  const id = newId();
  doc.transact(() => {
    const card = cardMap(doc, cardId)!;
    const siblings = readItems(card);
    const pos = placeAmong(siblings, index ?? siblings.length, (iid, p) => asMap(items.get(iid))?.set('pos', p));
    const item = new Y.Map<unknown>();
    items.set(id, item);
    item.set('text', new Y.Text(clip(text, ITEM_TEXT_MAX)));
    item.set('done', false);
    item.set('pos', pos);
  }, LOCAL);
  return id;
}

export function setItemDone(doc: Y.Doc, cardId: string, itemId: string, done: boolean): void {
  const item = itemMap(doc, cardId, itemId);
  if (!item || (item.get('done') === true) === done) return;
  doc.transact(() => item.set('done', done), LOCAL);
}

export function moveItem(doc: Y.Doc, cardId: string, itemId: string, index: number): void {
  const items = itemsOf(doc, cardId);
  const item = itemMap(doc, cardId, itemId);
  if (!items || !item) return;
  doc.transact(() => {
    const siblings = readItems(cardMap(doc, cardId)!).filter(i => i.id !== itemId);
    const pos = placeAmong(siblings, index, (iid, p) => asMap(items.get(iid))?.set('pos', p));
    if (item.get('pos') !== pos) item.set('pos', pos);
  }, LOCAL);
}

export function deleteItem(doc: Y.Doc, cardId: string, itemId: string): void {
  const items = itemsOf(doc, cardId);
  if (!items?.has(itemId)) return;
  doc.transact(() => items.delete(itemId), LOCAL);
}

/** A label as it is kept: one line, trimmed, at most LABEL_MAX characters. */
export function cleanLabel(label: string): string {
  return clip(oneLine(label).trim(), LABEL_MAX).trim();
}

export function setLabel(doc: Y.Doc, cardId: string, label: string, on: boolean): void {
  const labels = partOf(doc, cardId, 'labels');
  const l = cleanLabel(label);
  if (!labels || !l) return;
  if ((labels.get(l) === true) === on) return;
  doc.transact(() => { if (on) labels.set(l, true); else labels.delete(l); }, LOCAL);
}

const DUE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})?)?$/;

export function isDue(value: unknown): value is string {
  return typeof value === 'string' && DUE.test(value) && !Number.isNaN(Date.parse(value.length === 10 ? `${value}T00:00:00` : value));
}

export function setDue(doc: Y.Doc, cardId: string, due: string | null): void {
  const card = cardMap(doc, cardId);
  if (!card || (due !== null && !isDue(due))) return;
  if ((card.get('due') ?? null) === due) return;
  doc.transact(() => { if (due === null) card.delete('due'); else card.set('due', due); }, LOCAL);
}

/**
 * A card's nested map, made if the card has none (a card from before it
 * existed). Only then: two devices making one at once would each lose the
 * other's entries to the one that wins, which is why new cards get theirs at once.
 */
function partOf(doc: Y.Doc, cardId: string, part: 'labels' | 'assignees' | 'attachments' | 'items'): Y.Map<unknown> | null {
  const card = cardMap(doc, cardId);
  if (!card) return null;
  const have = asMap(card.get(part));
  if (have) return have;
  const made = new Y.Map<unknown>();
  doc.transact(() => card.set(part, made), LOCAL);
  return made;
}

/** The reminder the owner set for a card's due date, or none (AUTO: not undone). */
export function setCardReminder(doc: Y.Doc, cardId: string, reminderId: string | null): void {
  const card = cardMap(doc, cardId);
  if (!card || (reminderId !== null && !isId(reminderId))) return;
  if ((card.get('reminder') ?? null) === reminderId) return;
  doc.transact(() => { if (reminderId === null) card.delete('reminder'); else card.set('reminder', reminderId); }, AUTO);
}

/** Point a card at one of the note's attachments, or stop pointing at it. */
export function setAttachment(doc: Y.Doc, cardId: string, attachmentId: string, on: boolean): void {
  const refs = partOf(doc, cardId, 'attachments');
  if (!refs || !isId(attachmentId)) return;
  if ((refs.get(attachmentId) === true) === on) return;
  doc.transact(() => { if (on) refs.set(attachmentId, true); else refs.delete(attachmentId); }, LOCAL);
}

export function setAssignee(doc: Y.Doc, cardId: string, personId: string, on: boolean): void {
  const assignees = partOf(doc, cardId, 'assignees');
  if (!assignees || !isId(personId)) return;
  if ((assignees.get(personId) === true) === on) return;
  doc.transact(() => { if (on) assignees.set(personId, true); else assignees.delete(personId); }, LOCAL);
}

/** A person's own map in `people`, made from an older single value (which loses any address it held). */
function personMap(people: Y.Map<unknown>, id: string): Y.Map<unknown> {
  const v = people.get(id);
  if (v instanceof Y.Map) return v;
  const old = personFields(v);
  const made = new Y.Map<unknown>();
  people.set(id, made);
  if (old) {
    for (const key of ['name', 'current', 'owner', 'n'] as const) if (old[key] !== undefined) made.set(key, old[key]);
  }
  return made;
}

/**
 * The owner's device's part of a board's people (lib/board/people): its own
 * entry, with its name; a number for each person, once, for a label while they
 * have no name; and "no longer current" for someone whose share the owner took
 * away. It never adds anyone: each person adds themselves when they open the
 * board (joinBoard). The owner's list of shares (`shares`: every share it has,
 * whatever its recipient did) cannot say who turned a share away, and must
 * not: the sharer gets the same answer whether someone declined, blocked them,
 * is waiting for a parent's approval, or has not acted yet. So someone who
 * leaves by themselves stays current, as if they stayed. Nothing of an older
 * board's people stays, addresses and all (renamePeople takes what can be kept
 * first). Only what changed is written.
 */
export function setPeople(doc: Y.Doc, roster: { ownerName: string; shares: readonly string[] }): void {
  const people = asMap(metaOf(doc).get('people'));
  const stored = new Map<string, { fields: PersonFields; whole: boolean }>();
  for (const [id, v] of people?.entries() ?? []) {
    const fields = personFields(v);
    if (fields) stored.set(id, { fields, whole: v instanceof Y.Map });
  }
  let top = 1;
  for (const { fields } of stored.values()) if (typeof fields.n === 'number' && fields.n > top) top = fields.n;
  const shares = new Set(roster.shares);
  const want = new Map<string, { name?: string; current: boolean; owner?: true; n: number }>();
  want.set(OWNER_PERSON, { name: clip(oneLine(roster.ownerName), 200), current: true, owner: true, n: 1 });
  for (const [id, { fields }] of stored) {
    if (id === OWNER_PERSON || LEGACY_PERSON.test(id)) continue;
    const n = typeof fields.n === 'number' && fields.n > 0 ? fields.n : ++top;
    want.set(id, { current: shares.has(id), n });
  }
  const drop = [...stored.keys()].filter(id => LEGACY_PERSON.test(id));
  const differs = (id: string, p: { name?: string; current: boolean; owner?: true; n: number }) => {
    const now = stored.get(id);
    if (!now || !now.whole || now.fields.email !== undefined) return true;
    const f = now.fields;
    return (p.name !== undefined && f.name !== p.name) || (f.current !== false) !== p.current
      || (f.owner === true) !== (p.owner === true) || f.n !== p.n;
  };
  const changes = [...want].filter(([id, p]) => differs(id, p));
  if (changes.length === 0 && drop.length === 0 && people) return;
  doc.transact(() => {
    ensureMeta(doc);
    const map = asMap(metaOf(doc).get('people'))!;
    for (const id of drop) map.delete(id);
    for (const [id, p] of changes) {
      const person = personMap(map, id);
      if (p.name !== undefined && person.get('name') !== p.name) person.set('name', p.name);
      if (person.get('current') !== p.current) person.set('current', p.current);
      if (p.owner && person.get('owner') !== true) person.set('owner', true);
      if (!p.owner && person.has('owner')) person.delete('owner');
      if (person.get('n') !== p.n) person.set('n', p.n);
    }
  }, AUTO);
}

/**
 * Someone in the note opens the board: their device adds them to its people
 * (`id`: their share, lib/board/people sharePerson), current, with their own
 * name when they have one. The people in a note see each other's names, never
 * their addresses. Nothing is written when nothing would change.
 */
export function joinBoard(doc: Y.Doc, id: string, name: string): void {
  if (!isId(id) || LEGACY_PERSON.test(id) || id === OWNER_PERSON) return;
  const clean = clip(oneLine(name), 200);
  const now = personFields(asMap(metaOf(doc).get('people'))?.get(id));
  const whole = asMap(metaOf(doc).get('people'))?.get(id) instanceof Y.Map;
  if (now && whole && now.current !== false && (!clean || now.name === clean)) return;
  doc.transact(() => {
    ensureMeta(doc);
    const person = personMap(asMap(metaOf(doc).get('people'))!, id);
    if (person.get('current') !== true) person.set('current', true);
    if (clean && person.get('name') !== clean) person.set('name', clean);
  }, AUTO);
}

/**
 * Cards given to someone under an older id given to them under the new one
 * (`renames`: old id to new), and the old entries gone: older boards keyed
 * people by their address (lib/board/people legacyPersonId).
 */
export function renamePeople(doc: Y.Doc, renames: ReadonlyMap<string, string>): void {
  const moves: { assignees: Y.Map<unknown>; from: string; to: string }[] = [];
  for (const [, v] of cardsOf(doc).entries()) {
    const assignees = asMap(asMap(v)?.get('assignees'));
    if (!assignees) continue;
    for (const [from, to] of renames) {
      if (assignees.get(from) === true && isId(to)) moves.push({ assignees, from, to });
    }
  }
  const people = asMap(metaOf(doc).get('people'));
  const gone = [...renames.keys()].filter(id => people?.has(id));
  if (moves.length === 0 && gone.length === 0) return;
  doc.transact(() => {
    for (const { assignees, from, to } of moves) {
      assignees.delete(from);
      assignees.set(to, true);
    }
    for (const id of gone) people!.delete(id);
  }, AUTO);
}

// ─── Building whole boards ───────────────────────────────────────────────────

/**
 * A board as one Yjs update, made in a document of its own by `clientId`.
 * It is always loaded into another document (`loadBoard`), which edits under
 * a random client id of its own: two devices that build the same seed and
 * then edit it must never write as the same client.
 */
function buildUpdate(spec: BoardSpec, ids: () => string, clientId?: number): Uint8Array {
  const doc = new Y.Doc();
  if (clientId !== undefined) doc.clientID = clientId;
  doc.transact(() => {
    ensureMeta(doc);
    const colKeys = spreadKeys(spec.columns.length);
    spec.columns.forEach((col, i) => {
      const colId = ids();
      writeColumn(doc, colId, col.title, colKeys[i]);
      const cardKeys = spreadKeys(col.cards.length);
      col.cards.forEach((card, j) => writeCard(doc, ids(), colId, cardKeys[j], card, ids));
    });
    const looseKeys = spreadKeys(spec.loose?.length ?? 0);
    (spec.loose ?? []).forEach((card, j) => writeCard(doc, ids(), '', looseKeys[j], card, ids));
  });
  const update = Y.encodeStateAsUpdate(doc);
  doc.destroy();
  return update;
}

/** A new board with these columns and no cards (the default columns are words in the language shown). */
export function newBoardState(columnTitles: string[]): Uint8Array {
  return buildUpdate({ columns: columnTitles.map(title => ({ title, cards: [] })) }, newId);
}

/**
 * A board made whole from a spec, with new ids throughout: an import's, which
 * then edits, merges and is written as text as any other board. The spec's
 * words are expected to fit the limits above already: longer ones are cut
 * (`clip`), so an importer splits them before.
 */
export function boardFromSpec(spec: BoardSpec): Uint8Array {
  return buildUpdate(spec, newId);
}

/**
 * A copy of the board to start another from: the same columns and cards, with
 * new ids throughout, and nobody assigned (the copy is nobody else's).
 */
export function duplicateState(doc: Y.Doc): Uint8Array {
  const view = readBoard(doc);
  const card = (c: CardView): CardSpec => ({
    title: c.title,
    text: c.text,
    items: c.items.map(i => ({ text: i.text, done: i.done })),
    labels: c.labels,
    due: c.due,
  });
  return buildUpdate({
    columns: view.columns.map(col => ({ title: col.title, cards: col.cards.map(card) })),
    loose: view.loose.map(card),
  }, newId);
}

/** A working document holding `state`, editing under a client id of its own. */
export function loadBoard(state: Uint8Array): Y.Doc {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, state);
  return doc;
}

/** The board's state as it is saved. */
export function encodeState(doc: Y.Doc): Uint8Array {
  return Y.encodeStateAsUpdate(doc);
}

/** Several states of one board as one: everything any of them holds. */
export function mergeStates(states: Uint8Array[]): Uint8Array {
  const doc = new Y.Doc();
  for (const s of states) Y.applyUpdate(doc, s);
  const out = Y.encodeStateAsUpdate(doc);
  doc.destroy();
  return out;
}

/**
 * Bumped whenever parseMarkdown or buildUpdate would build a different board
 * from the same text. It is part of the seed: two versions must not mint
 * different content under the same client id and clock, which Yjs cannot tell
 * apart and would merge into a broken document. Under different seeds the
 * two only add up, the safe failure.
 */
const REBUILD_VERSION = 1;

/**
 * A board read from `body`, built the same on every device: its client id and
 * every id come from BLAKE3 of the text, so two devices that rebuild the same
 * text make the very same update, and merging them changes nothing.
 */
export function rebuildFromMarkdown(body: string): Uint8Array {
  const seed = blake3(new TextEncoder().encode(`pingolin-note-board:${REBUILD_VERSION}:${body ?? ''}`));
  const clientId = (seed[0] | (seed[1] << 8) | (seed[2] << 16) | (seed[3] << 24)) >>> 0;
  let n = 0;
  const ids = () => {
    const input = new Uint8Array(seed.length + 4);
    input.set(seed);
    new DataView(input.buffer).setUint32(seed.length, n++);
    return idFromBytes(blake3(input));
  };
  return buildUpdate(parseMarkdown(body), ids, clientId);
}

// ─── Size ────────────────────────────────────────────────────────────────────

/** The board's state size, encoded: what the cap counts. */
export function stateSize(doc: Y.Doc): number {
  return Y.encodeStateAsUpdate(doc).byteLength;
}

export { isKey };
