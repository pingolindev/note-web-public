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

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  countedPeople, isFull, reminderLine, reminderRefusal, shareLine, shareRefusal, type PlanNumbers,
} from './freePlan';
import { translate } from './i18n/translate';

/**
 * The free plan's lines in the Share panel and the reminder bell (3
 * shared notes, 2 people each, 10 reminders; notebooks and no limits
 * are Premium). GET /api/v1/quota serves the numbers and the counts.
 */
const FREE: PlanNumbers = {
  max_shared_items: 3, shared_items: 2, max_share_recipients: 2, max_active_reminders: 10, active_reminders: 4,
};
const PREMIUM: PlanNumbers = {
  max_shared_items: -1, shared_items: null, max_share_recipients: -1, max_active_reminders: -1, active_reminders: null,
};

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

describe('the Share panel on the free plan', () => {
  it('says how many notes are shared while this one is not shared yet', () => {
    const line = shareLine(FREE, { notebook: false, people: 0 });
    expect(line).toEqual({ kind: 'notes', used: 2, max: 3 });
    expect(isFull(line)).toBe(false);
    expect(translate('en', 'share.freeNotesUsed', { used: 2, max: 3 })).toBe('2 of 3 shared notes on the free plan');
  });

  it('and how many people it is shared with once it is', () => {
    const line = shareLine({ ...FREE, shared_items: 3 }, { notebook: false, people: 1 });
    expect(line).toEqual({ kind: 'people', used: 1, max: 2 });
    expect(isFull(line)).toBe(false);
    expect(translate('en', 'share.freePeopleUsed', { used: 1, max: 2 })).toBe('1 of 2 people on the free plan');
  });

  it('gives the invite field to the upgrade prompt when no note is left to share', () => {
    const line = shareLine({ ...FREE, shared_items: 3 }, { notebook: false, people: 0 });
    expect(line).toEqual({ kind: 'notesFull', max: 3 });
    expect(isFull(line)).toBe(true);
    expect(translate('en', 'share.freeNotesFull', { max: 3 })).toBe('You can share up to 3 notes on the free plan.');
    // A plan that ran out, with more shared than it allows now.
    expect(shareLine({ ...FREE, shared_items: 5 }, { notebook: false, people: 0 })).toEqual({ kind: 'notesFull', max: 3 });
  });

  it('and when the note has as many people as a note can have', () => {
    const line = shareLine(FREE, { notebook: false, people: 2 });
    expect(line).toEqual({ kind: 'peopleFull', max: 2 });
    expect(isFull(line)).toBe(true);
    expect(translate('en', 'share.freePeopleFull', { max: 2 }))
      .toBe('You can share a note with up to 2 people on the free plan.');
    // A shared note takes people while it has room, however many notes are shared.
    expect(shareLine({ ...FREE, shared_items: 5 }, { notebook: false, people: 1 })).toEqual({ kind: 'people', used: 1, max: 2 });
  });

  it('says a notebook is Premium', () => {
    const line = shareLine(FREE, { notebook: true, people: 0 });
    expect(line).toEqual({ kind: 'notebook' });
    expect(isFull(line)).toBe(true);
    expect(translate('en', 'share.notebookPremium')).toBe('Sharing notebooks is a Premium feature.');
  });

  it('says nothing on Premium, or when the server gave no numbers', () => {
    for (const target of [{ notebook: false, people: 0 }, { notebook: false, people: 5 }, { notebook: true, people: 3 }]) {
      expect(shareLine(PREMIUM, target)).toBeNull();
      expect(shareLine(null, target)).toBeNull();
      // A server from before the free plan's numbers.
      expect(shareLine({}, target)).toBeNull();
    }
    // A count the server could not read.
    expect(shareLine({ ...FREE, shared_items: null }, { notebook: false, people: 0 })).toBeNull();
  });

  it("counts the people the server counts: not an invitation that ran out, not the notebook's", () => {
    expect(countedPeople([
      {}, { invite_expired: false, via_notebook: false }, { invite_expired: true }, { via_notebook: true },
    ])).toBe(2);
    expect(countedPeople([])).toBe(0);
  });

  it("names the limit a refused share hit, from the 402's code and counts", () => {
    expect(shareRefusal('quota_shared_items_exceeded', { limit: 3 })).toEqual({ kind: 'notesFull', max: 3 });
    expect(shareRefusal('quota_share_recipients_exceeded', { limit: 2 })).toEqual({ kind: 'peopleFull', max: 2 });
    expect(shareRefusal('premium_required_notebook_sharing')).toEqual({ kind: 'notebook' });
    // Any other 402 (a server from before the free plan's sharing): the plain upgrade prompt.
    expect(shareRefusal('premium_required_sharing')).toBeNull();
    expect(shareRefusal(undefined)).toBeNull();
    expect(shareRefusal('quota_shared_items_exceeded')).toBeNull();
  });

  it('is what the panel shows: the line while there is room, the upgrade prompt in place of the field when not', () => {
    const panel = read('../components/SharePanel.tsx');
    expect(panel).toContain('?? shareLine(plan(), { notebook: isNotebook(), people: countedPeople(shares()) }));');
    expect(panel).toContain('<Show when={upgradeWords()} fallback={<>');
    expect(panel).toContain('{(words) => <UpgradePrompt message={words()} />}');
    expect(panel).toContain('data-testid="share-plan-line"');
    expect(panel).toContain('setRefusedLine(shareRefusal(r.error_code, r.quota));');
    // The people with access stay listed when there is no room for anyone else.
    expect(panel).not.toContain("<Show when={status() !== 'upgrade' && !takenDown()}>");
  });
});

describe('the reminder bell on the free plan', () => {
  it('says how many reminders wait, of how many', () => {
    expect(reminderLine(FREE, { moving: false })).toEqual({ kind: 'count', used: 4, max: 10 });
    expect(translate('en', 'reminders.freeUsed', { used: 4, max: 10 })).toBe('4 of 10 reminders on the free plan');
  });

  it('gives the presets to the upgrade prompt when ten wait', () => {
    const line = reminderLine({ ...FREE, active_reminders: 10 }, { moving: false });
    expect(line).toEqual({ kind: 'full', max: 10 });
    expect(isFull(line)).toBe(true);
    expect(translate('en', 'reminders.freeFull', { max: 10 })).toBe('You can have up to 10 reminders on the free plan.');
  });

  it("but moving the note's reminder is never one more", () => {
    const line = reminderLine({ ...FREE, active_reminders: 12 }, { moving: true });
    expect(line).toEqual({ kind: 'count', used: 12, max: 10 });
    expect(isFull(line)).toBe(false);
  });

  it('says nothing on Premium, or when the server gave no numbers', () => {
    expect(reminderLine(PREMIUM, { moving: false })).toBeNull();
    expect(reminderLine(null, { moving: false })).toBeNull();
    expect(reminderLine({}, { moving: false })).toBeNull();
  });

  it("names the limit a refused reminder hit; any other 402 keeps reminders' Premium line", () => {
    expect(reminderRefusal('quota_active_reminders_exceeded', { limit: 10 })).toEqual({ kind: 'full', max: 10 });
    expect(reminderRefusal('premium_required_reminders', { limit: 0 })).toBeNull();
    expect(reminderRefusal('quota_active_reminders_exceeded')).toBeNull();
  });

  it('is what the bell and a card show, and a move replaces the old reminder in one step', () => {
    const bell = read('../components/ReminderPicker.tsx');
    expect(bell).toContain("const planLine = () => refusedLine() ?? reminderLine(plan(), { moving: !!props.existing });");
    expect(bell).toContain("remindersStore.create(props.noteId, date, handleFire, { replaces: props.existing?.id })");
    expect(bell).toContain('data-testid="reminder-plan-line"');
    // Never deleted first: a refused move would leave the note with none.
    expect(bell).not.toContain('await remindersStore.delete(props.existing.id);\n    }\n    const result');
    const card = read('../components/BoardCardDialog.tsx');
    expect(card).toContain("t('reminders.freeFull', { max: problem.max })");
    const modal = read('../components/NoteModal.tsx');
    expect(modal).toContain('createForCard(noteId, at, sealed, fireCardReminder, { replaces: old ?? undefined })');
    expect(modal).toContain('if (!made.replaced) await dropOldReminder(old);');
  });
});
