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
 * A Trello board, as Trello's "Export as JSON" writes it, made into a board
 * (lib/board/model).
 *
 * Reading (`readTrelloExport`): the file is untrusted. Every field is checked
 * for its type and a wrong one is read as absent; a file that is not a board,
 * or holds more than any board could, is refused as a whole.
 *
 * Building (`buildTrelloBoard`): lists become columns and cards become cards,
 * both in Trello's order. A card keeps its description, due date, labels,
 * checklists, attachments (as links in its text), custom field values and
 * comments (as text). Archived lists and cards are left out, the cards
 * counted. Nothing is cut: a text longer than a card or a checklist item may
 * hold goes on in a further card or item right below. A board too big to keep
 * is built again without its comments, and refused when it is still too big.
 *
 * Nothing here reads anything but the file: an attachment's link stays a
 * link, an image in the text becomes a link to it, and only http and https
 * addresses become links at all.
 */

import {
  BOARD_MAX_BYTES,
  boardFromSpec,
  CARD_TEXT_MAX,
  CARD_TITLE_MAX,
  cleanLabel,
  COLUMN_TITLE_MAX,
  isDue,
  ITEM_TEXT_MAX,
  type BoardSpec,
  type CardSpec,
} from '../board/model';

// ─── What a board export holds ───────────────────────────────────────────────

export interface TrelloLabel { name: string; color: string | null }
export interface TrelloItem { name: string; done: boolean }
export interface TrelloChecklist { name: string; items: TrelloItem[] }
export interface TrelloAttachment { name: string; url: string; upload: boolean }
export interface TrelloComment { author: string | null; text: string; at: number }
export interface TrelloField { name: string; type: string; options: Map<string, string> }
export interface TrelloFieldValue { field: string; text: string | null; number: string | null; date: string | null; checked: boolean; option: string | null }

export interface TrelloCard {
  id: string;
  list: string;
  name: string;
  desc: string;
  closed: boolean;
  labels: string[];
  due: string | null;
  dueComplete: boolean;
  attachments: TrelloAttachment[];
  fields: TrelloFieldValue[];
}

export interface TrelloList { id: string; name: string; closed: boolean }

export interface TrelloBoard {
  name: string;
  desc: string;
  /** In Trello's order. */
  lists: TrelloList[];
  /** In Trello's order within each list. */
  cards: TrelloCard[];
  labels: Map<string, TrelloLabel>;
  /** By card id, in Trello's order. */
  checklists: Map<string, TrelloChecklist[]>;
  fields: Map<string, TrelloField>;
  /** By card id, oldest first. */
  comments: Map<string, TrelloComment[]>;
  /** The file holds as many actions as Trello writes into one: older comments are not in it. */
  actionsFull: boolean;
}

export type TrelloRead = { ok: true; board: TrelloBoard } | { ok: false; reason: 'notBoard' | 'tooBig' };

/** The most of a file this page reads: more is no board a note could hold. */
export const TRELLO_FILE_MAX_BYTES = 64 * 1024 * 1024;
/** How many actions Trello puts in one export, the newest. */
export const TRELLO_ACTIONS_KEPT = 1000;

/**
 * The most of each kind a file may hold, archived ones included. Well past
 * what fits in one board (BOARD_MAX_BYTES): a file over them is refused before
 * anything is built from it.
 */
const MAX = { lists: 5_000, cards: 20_000, checklists: 20_000, checkItems: 200_000, actions: 200_000, labels: 5_000, fields: 1_000, attachments: 100_000 };

// ─── Reading untrusted JSON ──────────────────────────────────────────────────

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const strOrNull = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const objs = (v: unknown): Obj[] => arr(v).filter(isObj);

/** A position as Trello writes it (a number); anything else sorts after the numbered ones, in file order. */
function posOf(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return Number.POSITIVE_INFINITY;
}

/** `entries` in Trello's order: by position, ties in the order the file has them. */
function inOrder<T>(entries: T[], pos: (e: T) => unknown): T[] {
  return entries
    .map((e, i) => ({ e, i, p: posOf(pos(e)) }))
    .sort((a, b) => (a.p === b.p ? a.i - b.i : a.p < b.p ? -1 : 1))
    .map(x => x.e);
}

/** Whether a file is a Trello board export: its own name, lists and cards. */
function looksLikeBoard(data: unknown): data is Obj {
  return isObj(data) && typeof data.name === 'string' && Array.isArray(data.lists) && Array.isArray(data.cards);
}

export function readTrelloExport(data: unknown): TrelloRead {
  if (!looksLikeBoard(data)) return { ok: false, reason: 'notBoard' };
  const raw = {
    lists: arr(data.lists), cards: arr(data.cards), checklists: arr(data.checklists), actions: arr(data.actions),
    labels: arr(data.labels), fields: arr(data.customFields),
  };
  const checkItems = objs(raw.checklists).reduce((n, c) => n + arr(c.checkItems).length, 0);
  const attachments = objs(raw.cards).reduce((n, c) => n + arr(c.attachments).length, 0);
  if (raw.lists.length > MAX.lists || raw.cards.length > MAX.cards || raw.checklists.length > MAX.checklists
    || checkItems > MAX.checkItems || raw.actions.length > MAX.actions || raw.labels.length > MAX.labels
    || raw.fields.length > MAX.fields || attachments > MAX.attachments) {
    return { ok: false, reason: 'tooBig' };
  }

  const lists: TrelloList[] = inOrder(objs(raw.lists), l => l.pos)
    .map(l => ({ id: str(l.id), name: str(l.name), closed: l.closed === true }));

  const labels = new Map<string, TrelloLabel>();
  for (const l of objs(raw.labels)) {
    if (str(l.id)) labels.set(str(l.id), { name: str(l.name), color: strOrNull(l.color) });
  }

  const fields = new Map<string, TrelloField>();
  for (const f of objs(raw.fields)) {
    if (!str(f.id)) continue;
    const options = new Map<string, string>();
    for (const o of objs(f.options)) {
      const value = isObj(o.value) ? str(o.value.text) : '';
      if (str(o.id)) options.set(str(o.id), value);
    }
    fields.set(str(f.id), { name: str(f.name), type: str(f.type), options });
  }

  const cards: TrelloCard[] = inOrder(objs(raw.cards), c => c.pos).map(c => {
    // A label the board no longer lists is read from the card's own copy of it.
    for (const l of objs(c.labels)) {
      if (str(l.id) && !labels.has(str(l.id))) labels.set(str(l.id), { name: str(l.name), color: strOrNull(l.color) });
    }
    return {
      id: str(c.id),
      list: str(c.idList),
      name: str(c.name),
      desc: str(c.desc),
      closed: c.closed === true,
      labels: arr(c.idLabels).filter((id): id is string => typeof id === 'string'),
      due: strOrNull(c.due),
      dueComplete: c.dueComplete === true,
      attachments: inOrder(objs(c.attachments), a => a.pos)
        .map(a => ({ name: str(a.name) || str(a.fileName), url: str(a.url), upload: a.isUpload === true }))
        .filter(a => a.url !== ''),
      fields: objs(c.customFieldItems).map(v => {
        const value = isObj(v.value) ? v.value : {};
        return {
          field: str(v.idCustomField),
          text: strOrNull(value.text),
          number: strOrNull(value.number),
          date: strOrNull(value.date),
          checked: value.checked === 'true' || value.checked === true,
          option: strOrNull(v.idValue),
        };
      }),
    };
  });

  const checklists = new Map<string, TrelloChecklist[]>();
  for (const c of inOrder(objs(raw.checklists), c => c.pos)) {
    const card = str(c.idCard);
    if (!card) continue;
    const items = inOrder(objs(c.checkItems), i => i.pos).map(i => ({ name: str(i.name), done: i.state === 'complete' }));
    const all = checklists.get(card) ?? [];
    all.push({ name: str(c.name), items });
    checklists.set(card, all);
  }

  const comments = new Map<string, TrelloComment[]>();
  for (const a of objs(raw.actions)) {
    if (a.type !== 'commentCard' || !isObj(a.data)) continue;
    const card = isObj(a.data.card) ? str(a.data.card.id) : '';
    const text = str(a.data.text);
    if (!card || !text.trim()) continue;
    const who = isObj(a.memberCreator) ? (str(a.memberCreator.fullName) || str(a.memberCreator.username)) : '';
    const at = Date.parse(str(a.date));
    const all = comments.get(card) ?? [];
    all.push({ author: who || null, text, at: Number.isFinite(at) ? at : 0 });
    comments.set(card, all);
  }
  for (const all of comments.values()) all.sort((x, y) => x.at - y.at);

  return {
    ok: true,
    board: {
      name: str(data.name),
      desc: str(data.desc),
      lists,
      cards,
      labels,
      checklists,
      fields,
      comments,
      actionsFull: raw.actions.length >= TRELLO_ACTIONS_KEPT,
    },
  };
}

// ─── Text ────────────────────────────────────────────────────────────────────

/** The zero-width space, word joiner and byte order mark: Trello leaves them in its text. */
const ZERO_WIDTH = /[​⁠﻿]/g;
/** A markdown link or image: `[text](address "title")`, the text with one level of brackets inside. */
const MD_LINK = /(!?)\[((?:[^[\]\\]|\\.|\[[^[\]]*\])*)\]\(\s*(<[^>\n]*>|[^\s()<>]+(?:\([^\s()]*\)[^\s()<>]*)*)(?:\s+(?:"[^"\n]*"|'[^'\n]*'|\([^)\n]*\)))?\s*\)/g;
/** An address in angle brackets, `<scheme:…>`. */
const AUTOLINK = /<([a-zA-Z][a-zA-Z0-9+.-]{1,31}):([^<>\s]*)>/g;

const isWeb = (url: string) => /^https?:\/\/[^\s]+$/i.test(url);

/** An address that does not open: shown as code, so no reader makes a link of it. */
const asCode = (url: string) => `\`${url.replace(/`/g, '')}\``;

/**
 * Trello's text as it should read here: the zero-width characters it leaves
 * out, its link titles (`"smartCard-inline"`) gone, an image a link to it, and
 * a link to anything but a web address left as words with the address beside
 * them, not a link.
 */
export function cleanTrelloText(text: string): string {
  return text
    .replace(ZERO_WIDTH, '')
    .replace(MD_LINK, (_whole, _image: string, label: string, target: string) => {
      const url = target.startsWith('<') ? target.slice(1, -1).trim() : target;
      if (!isWeb(url)) return label.trim() ? `${label} ${asCode(url)}` : asCode(url);
      return label.trim() === '' || label === url ? url : `[${label}](${url})`;
    })
    .replace(AUTOLINK, (whole, scheme: string, rest: string) => (/^https?$/i.test(scheme) ? whole : asCode(`${scheme}:${rest}`)));
}

/** One line: what a title holds. */
const oneLine = (s: string) => s.replace(/[\r\n]+/g, ' ');

const isHighSurrogate = (c: number) => c >= 0xd800 && c <= 0xdbff;

/** Where to end a piece of at most `max` characters: at a line break or a space well inside it, never inside a surrogate pair. */
function cutAt(text: string, max: number): number {
  if (text.length <= max) return text.length;
  let cut = text.lastIndexOf('\n', max);
  if (cut < max / 2) cut = text.lastIndexOf(' ', max);
  if (cut < max / 2) cut = max;
  if (isHighSurrogate(text.charCodeAt(cut - 1))) cut--;
  return Math.max(cut, 1);
}

/**
 * `text` as pieces of at most `max` characters, the later ones starting with
 * `mark`, cut at a line break or a space where one is near. The break a piece
 * ends at is all that is left out.
 */
export function pieces(text: string, max: number, mark = ''): string[] {
  const out: string[] = [];
  let rest = text;
  let room = max;
  while (rest.length > room) {
    const cut = cutAt(rest, room);
    out.push((out.length ? mark : '') + rest.slice(0, cut).replace(/[ \n]+$/, ''));
    rest = rest.slice(cut).replace(/^[ \n]/, '');
    room = max - mark.length;
  }
  out.push((out.length ? mark : '') + rest);
  return out;
}

/** A title of at most `max` characters, ending with an ellipsis where it was cut, and the rest of it. */
export function splitTitle(title: string, max: number): { head: string; rest: string } {
  if (title.length <= max) return { head: title, rest: '' };
  const cut = cutAt(title, max - 1);
  return { head: `${title.slice(0, cut).trimEnd()}…`, rest: title.slice(cut).trimStart() };
}

// ─── The words a board is written with ───────────────────────────────────────

/** The words the cards are written with, in the language shown (the parser gives them). */
export interface TrelloWords {
  /** The heading over a card's comments. */
  comments: string;
  commentBy(name: string, date: string): string;
  /** A comment whose author the file does not name. */
  someone: string;
  /** A due date Trello had marked complete. */
  dueDone(date: string): string;
  /** The title of a card that goes on with the text of the one above. */
  continued(title: string): string;
  /** The title of the card that holds the board's own description. */
  aboutBoard: string;
  /** A custom field's value, or an address that is not a link, as a line. */
  field(name: string, value: string): string;
  /** A label's whole name, where the label itself had to be shortened. */
  labelInFull(name: string): string;
  /** A label colour's name ("green", "sky_dark"), for a label with no name; null for none. */
  colour(color: string): string | null;
  /** A day, as the person reads one. */
  day(at: number): string;
  /** A moment, as the person reads one. */
  moment(at: number): string;
}

// ─── Building the board ──────────────────────────────────────────────────────

/** What became of the board's parts that did not come over as they were. */
export interface TrelloLeftOut {
  /** Archived cards, and the cards of archived lists. */
  archived: number;
  /** Files uploaded to Trello: their cards link to them there. */
  files: number;
  /** The comments were left out so the board fits. */
  comments: boolean;
  /** The file holds Trello's newest actions only: older comments are not in it. */
  olderComments: boolean;
}

export type TrelloBuilt =
  | { ok: true; state: Uint8Array; leftOut: TrelloLeftOut }
  | { ok: false; reason: 'tooBig'; hadComments: boolean };

/** A label's name: its own, or its colour's, in the language shown. Null for a label with neither. */
function labelName(label: TrelloLabel, words: TrelloWords): string | null {
  const own = oneLine(label.name.replace(ZERO_WIDTH, '')).trim();
  if (own) return own;
  return label.color ? words.colour(label.color) : null;
}

/** A custom field's value as a line, or null for one that says nothing. */
function fieldLine(value: TrelloFieldValue, board: TrelloBoard, words: TrelloWords): string | null {
  const field = board.fields.get(value.field);
  if (!field) return null;
  let shown: string | null = null;
  if (field.type === 'checkbox') shown = value.checked ? '✓' : null;
  else if (field.type === 'date' && value.date) shown = Number.isFinite(Date.parse(value.date)) ? words.day(Date.parse(value.date)) : value.date;
  else if (field.type === 'list') shown = value.option ? (field.options.get(value.option) ?? null) : null;
  else shown = value.text ?? value.number ?? value.date;
  const name = oneLine(field.name.replace(ZERO_WIDTH, '')).trim();
  return shown && shown.trim() ? words.field(name, cleanTrelloText(shown).trim()) : null;
}

/**
 * An attachment as a line of the card's text: a link to it under its name, or
 * its name and its address side by side when the name would break the link,
 * or when the address is no web address (then not a link at all).
 */
function attachmentLine(a: TrelloAttachment, words: TrelloWords): string {
  const name = oneLine(a.name.replace(ZERO_WIDTH, '')).trim();
  if (!isWeb(a.url)) return words.field(name || '…', asCode(a.url));
  if (!name || name === a.url) return a.url;
  if (/[[\]]/.test(name)) return words.field(name, a.url);
  return /[()]/.test(a.url) ? `[${name}](<${a.url}>)` : `[${name}](${a.url})`;
}

/** A card's checklists as its one list: each item named after its checklist when there are several, split where too long. */
function itemsOf(lists: TrelloChecklist[], words: TrelloWords): { text: string; done: boolean }[] {
  const named = lists.length > 1;
  const out: { text: string; done: boolean }[] = [];
  for (const list of lists) {
    const listName = oneLine(cleanTrelloText(list.name)).trim();
    for (const item of list.items) {
      const own = oneLine(cleanTrelloText(item.name)).trim();
      const text = named && listName ? words.field(listName, own) : own;
      for (const piece of pieces(text, ITEM_TEXT_MAX, '…')) out.push({ text: piece, done: item.done });
    }
  }
  return out;
}

/** A card, and the cards that carry on its text when it is longer than one card holds. */
function cardSpecs(card: TrelloCard, board: TrelloBoard, words: TrelloWords, withComments: boolean): CardSpec[] {
  const { head, rest } = splitTitle(oneLine(card.name.replace(ZERO_WIDTH, '')).trim(), CARD_TITLE_MAX);
  const parts: string[] = [];
  if (rest) parts.push(`…${rest}`);
  const desc = cleanTrelloText(card.desc).trim();
  if (desc) parts.push(desc);

  const fields = card.fields.map(v => fieldLine(v, board, words)).filter((l): l is string => l !== null);
  if (fields.length) parts.push(fields.join('\n'));

  const due = card.due && isDue(card.due) ? card.due : null;
  // A due date Trello marked complete would show here as overdue once it has
  // passed: it is kept in the text instead.
  if (due && card.dueComplete) parts.push(words.dueDone(words.day(Date.parse(due))));

  const labels: string[] = [];
  const inFull: string[] = [];
  for (const id of card.labels) {
    const label = board.labels.get(id);
    const name = label ? labelName(label, words) : null;
    const kept = name ? cleanLabel(name) : '';
    if (!kept) continue;
    if (!labels.includes(kept)) labels.push(kept);
    if (kept !== name) inFull.push(words.labelInFull(name!));
  }
  if (inFull.length) parts.push(inFull.join('\n'));

  if (card.attachments.length) parts.push(card.attachments.map(a => attachmentLine(a, words)).join('\n'));

  const comments = withComments ? (board.comments.get(card.id) ?? []) : [];
  if (comments.length) {
    const entries = comments.map(c =>
      `${words.commentBy(c.author ?? words.someone, words.moment(c.at))}\n${cleanTrelloText(c.text).trim()}`);
    parts.push([words.comments, ...entries].join('\n\n'));
  }

  const texts = pieces(parts.join('\n\n'), CARD_TEXT_MAX);
  const first: CardSpec = {
    title: head,
    text: texts[0],
    items: itemsOf(board.checklists.get(card.id) ?? [], words),
    labels,
    due: due && !card.dueComplete ? due : null,
  };
  return [first, ...texts.slice(1).map(text => ({ title: continuedTitle(head, words), text }))];
}

/** The title of a card that carries on another's text, cut to fit. */
function continuedTitle(title: string, words: TrelloWords): string {
  const whole = words.continued(title);
  if (whole.length <= CARD_TITLE_MAX) return whole;
  const room = Math.max(1, title.length - (whole.length - CARD_TITLE_MAX));
  return words.continued(splitTitle(title, room).head);
}

/** A card holding `title` and `text`, with further cards for a text too long for one. */
function textCards(title: string, text: string, words: TrelloWords): CardSpec[] {
  const { head, rest } = splitTitle(title, CARD_TITLE_MAX);
  const texts = pieces([rest ? `…${rest}` : '', text].filter(Boolean).join('\n\n'), CARD_TEXT_MAX);
  return [{ title: head, text: texts[0] }, ...texts.slice(1).map(t => ({ title: continuedTitle(head, words), text: t }))];
}

/** The board as a spec, and what was left out of it. */
export function trelloBoardSpec(board: TrelloBoard, words: TrelloWords, withComments: boolean): { spec: BoardSpec; leftOut: TrelloLeftOut } {
  const open = board.lists.filter(l => !l.closed && l.id);
  const byList = new Map<string, CardSpec[]>(open.map(l => [l.id, []]));
  let archived = 0;
  let files = 0;
  for (const card of board.cards) {
    const cards = byList.get(card.list);
    // An archived card, a card of an archived list, or one in a list the file
    // does not have: left out, and counted.
    if (card.closed || !cards) {
      archived++;
      continue;
    }
    files += card.attachments.filter(a => a.upload).length;
    cards.push(...cardSpecs(card, board, words, withComments));
  }

  const columns = open.map(list => {
    const { head, rest } = splitTitle(oneLine(list.name.replace(ZERO_WIDTH, '')).trim(), COLUMN_TITLE_MAX);
    // A name longer than a column's goes on in a card at its top.
    const lead = rest ? textCards(`…${rest}`, '', words) : [];
    return { title: head, cards: [...lead, ...byList.get(list.id)!] };
  });

  // The board's own description: a card of its own at the top of the board.
  const about = cleanTrelloText(board.desc).trim();
  const aboutCards = about ? textCards(words.aboutBoard, about, words) : [];
  const spec: BoardSpec = columns.length
    ? { columns: columns.map((c, i) => (i === 0 ? { ...c, cards: [...aboutCards, ...c.cards] } : c)) }
    : { columns: [], loose: aboutCards };

  const hadComments = open.length > 0 && board.cards.some(c => !c.closed && byList.has(c.list) && (board.comments.get(c.id)?.length ?? 0) > 0);
  return {
    spec,
    leftOut: { archived, files, comments: hadComments && !withComments, olderComments: withComments && board.actionsFull },
  };
}

/**
 * The board's state, built through the board model as every board is: with
 * its comments when it fits, else without them (and the page says so); when it
 * still does not fit, nothing.
 */
export function buildTrelloBoard(board: TrelloBoard, words: TrelloWords, max = BOARD_MAX_BYTES): TrelloBuilt {
  const whole = trelloBoardSpec(board, words, true);
  const state = boardFromSpec(whole.spec);
  if (state.byteLength <= max) return { ok: true, state, leftOut: whole.leftOut };
  const bare = trelloBoardSpec(board, words, false);
  const hadComments = bare.leftOut.comments;
  if (!hadComments) return { ok: false, reason: 'tooBig', hadComments };
  const smaller = boardFromSpec(bare.spec);
  if (smaller.byteLength <= max) return { ok: true, state: smaller, leftOut: bare.leftOut };
  return { ok: false, reason: 'tooBig', hadComments };
}
