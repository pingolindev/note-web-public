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

import type { ImportProgress, ImportedNote } from '../types';
import { localeTag, t } from '../../i18n';
import { boardMarkdown, loadBoard, readBoard } from '../../board/model';
import { stateToBase64 } from '../../board/session';
import { buildTrelloBoard, readTrelloExport, TRELLO_FILE_MAX_BYTES, type TrelloLeftOut, type TrelloWords } from '../trello';

/**
 * A Trello board export (Trello's "Export as JSON") as one board note
 * (lib/importers/trello). The file is all that is read: nothing is fetched
 * from Trello, its files and images included.
 *
 * Then a line for each thing that did not come over as it was, which the
 * import page shows under the count: the archived cards left out, the files
 * that stayed in Trello, and comments that were left out or are not in the file.
 */
export async function* parseTrelloJson(file: Blob): AsyncGenerator<ImportProgress> {
  if (file.size > TRELLO_FILE_MAX_BYTES) {
    yield { kind: 'error', message: t('importer.trelloTooBig') };
    return;
  }
  let data: unknown;
  try {
    data = JSON.parse(await file.text());
  } catch {
    yield { kind: 'error', message: t('importer.trelloUnreadable') };
    return;
  }
  const read = readTrelloExport(data);
  if (!read.ok) {
    yield { kind: 'error', message: read.reason === 'tooBig' ? t('importer.trelloTooBig') : t('importer.trelloNotBoard') };
    return;
  }
  const title = read.board.name.replace(/[\r\n]+/g, ' ').replace(/[​⁠﻿]/g, '').trim();
  yield { kind: 'parsing', current: 1, total: 1, currentTitle: title };

  const built = buildTrelloBoard(read.board, trelloWords());
  if (!built.ok) {
    yield {
      kind: 'error',
      message: built.hadComments ? t('importer.trelloTooBigWithoutComments') : t('importer.trelloTooBig'),
    };
    return;
  }
  // The text a board is also kept as (search, older apps), written from its
  // state as every board's is.
  const doc = loadBoard(built.state);
  const body = boardMarkdown(readBoard(doc));
  doc.destroy();
  const note: ImportedNote = {
    title,
    body,
    noteType: 'board',
    checklistItems: null,
    boardState: stateToBase64(built.state),
    labels: [],
    color: null,
    isPinned: false,
    isArchived: false,
    createdAt: null,
    updatedAt: null,
  };
  yield { kind: 'note', note };
  for (const line of leftOutLines(built.leftOut)) yield { kind: 'notice', line };
  yield { kind: 'done', total: 1 };
}

/** What the import page says about what did not come over, a line each. */
export function leftOutLines(left: TrelloLeftOut): string[] {
  const lines: string[] = [];
  if (left.archived > 0) lines.push(t('importer.trelloArchivedLeftOut', { count: left.archived }));
  if (left.files > 0) lines.push(t('importer.trelloFilesInTrello', { count: left.files }));
  if (left.comments) lines.push(t('importer.trelloCommentsLeftOut'));
  if (left.olderComments) lines.push(t('importer.trelloCaveatComments'));
  return lines;
}

/** A label colour's name in the language shown, by Trello's colour names; a colour this page does not know keeps Trello's word. */
function colourName(color: string): string | null {
  const m = /^([a-z]+)(?:_(dark|light))?$/.exec(color);
  const base = m ? ({
    green: () => t('colors.green'),
    yellow: () => t('colors.yellow'),
    orange: () => t('colors.orange'),
    red: () => t('colors.red'),
    purple: () => t('colors.purple'),
    blue: () => t('colors.blue'),
    pink: () => t('colors.pink'),
    sky: () => t('importer.trelloColorSky'),
    lime: () => t('importer.trelloColorLime'),
    black: () => t('importer.trelloColorBlack'),
  } as Record<string, () => string>)[m[1]]?.() : undefined;
  if (!base) return color.trim() || null;
  if (m![2] === 'dark') return t('importer.trelloColorDark', { color: base });
  if (m![2] === 'light') return t('importer.trelloColorLight', { color: base });
  return base;
}

/** Dates as the person reads them, in the language shown. */
function formatter(options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  try {
    return new Intl.DateTimeFormat(localeTag(), options);
  } catch {
    return new Intl.DateTimeFormat(undefined, options);
  }
}

/** The words the board's cards are written with, in the language shown. */
export function trelloWords(): TrelloWords {
  const day = formatter({ dateStyle: 'medium' });
  const moment = formatter({ dateStyle: 'medium', timeStyle: 'short' });
  return {
    comments: t('importer.trelloComments'),
    commentBy: (name, date) => t('importer.trelloCommentBy', { name, date }),
    someone: t('board.someone'),
    dueDone: (date) => t('importer.trelloDueDone', { date }),
    continued: (title) => t('importer.trelloContinued', { title }),
    aboutBoard: t('importer.trelloAboutBoard'),
    field: (name, value) => t('importer.trelloField', { name, value }),
    labelInFull: (name) => t('importer.trelloLabelInFull', { name }),
    colour: colourName,
    day: (at) => day.format(at),
    moment: (at) => moment.format(at),
  };
}
