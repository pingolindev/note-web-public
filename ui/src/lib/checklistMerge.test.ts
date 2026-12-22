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

import { describe, it, expect } from 'vitest';
import { mergeChecklist, mergeChecklistItems, type ChecklistVersion } from './checklistMerge';
import { withItemIds, type ChecklistItem } from './checklistItems';

/**
 * Two people edit one shared checklist. Neither window sees the other's save
 * until the server refuses the second one (409), and then the two edits are
 * put together against the version both came from. Sent against the newest
 * version instead, the second save would simply erase the first person's change
 * (stores/notes `expected_version: basedOn ?? existing.version`,
 * which is the newest version when no `basedOn` is given).
 */

const item = (id: string, text: string, checked = false): ChecklistItem => ({ id, text, checked });
/** A list as words: "a", "b✓". Ticked items end in ✓. */
const words = (items: readonly ChecklistItem[] | null) =>
  items === null ? null : items.map(i => `${i.text}${i.checked ? '✓' : ''}`);
/** What the checklist window draws: the open items in order, then the ticked ones. */
const shown = (items: readonly ChecklistItem[] | null) => items === null ? null : [
  ...items.filter(i => !i.checked).map(i => i.text),
  '|',
  ...items.filter(i => i.checked).map(i => i.text),
];

const milk = item('m', 'milk');
const eggs = item('e', 'eggs');
const bread = item('b', 'bread');
const base = [milk, eggs, bread];

describe('mergeChecklistItems', () => {
  it('keeps an item each side added', () => {
    const local = [...base, item('x', 'butter')];
    const server = [...base, item('y', 'jam')];
    expect(words(mergeChecklistItems(base, local, server))).toEqual(['milk', 'eggs', 'bread', 'jam', 'butter']);
  });

  it('takes a tick from one side and new words from the other for the same item', () => {
    // The local window ticked milk (Keep moves it under the open items); the
    // other person corrected its words.
    const local = [eggs, bread, { ...milk, checked: true }];
    const server = [{ ...milk, text: 'oat milk' }, eggs, bread];
    const merged = mergeChecklistItems(base, local, server);
    expect(shown(merged)).toEqual(['eggs', 'bread', '|', 'oat milk']);
    expect(merged!.find(i => i.id === 'm')).toEqual({ id: 'm', text: 'oat milk', checked: true });
  });

  it('both ticking different items keeps both ticks', () => {
    const local = [eggs, bread, { ...milk, checked: true }];
    const server = [milk, bread, { ...eggs, checked: true }];
    expect(shown(mergeChecklistItems(base, local, server))).toEqual(['bread', '|', 'milk', 'eggs']);
  });

  it('a removal on one side and nothing on the other: removed', () => {
    expect(words(mergeChecklistItems(base, [milk, bread], base))).toEqual(['milk', 'bread']);
    expect(words(mergeChecklistItems(base, base, [milk, bread]))).toEqual(['milk', 'bread']);
  });

  it('one side removes an item the other changed: a clash, never a silent loss', () => {
    expect(mergeChecklistItems(base, [milk, bread], [milk, { ...eggs, text: 'six eggs' }, bread])).toBeNull();
    expect(mergeChecklistItems(base, [milk, { ...eggs, checked: true }, bread], [milk, bread])).toBeNull();
  });

  it('both change the words of one item differently: a clash', () => {
    expect(mergeChecklistItems(base, [{ ...milk, text: 'whole milk' }, eggs, bread], [{ ...milk, text: 'oat milk' }, eggs, bread]))
      .toBeNull();
  });

  it('both make the same change: no clash', () => {
    const changed = [{ ...milk, text: 'oat milk' }, eggs, bread];
    expect(words(mergeChecklistItems(base, changed, changed))).toEqual(['oat milk', 'eggs', 'bread']);
  });

  it('a move made here is kept when the server did not move that item', () => {
    // Dragged bread to the top here; the other person added an item.
    const local = [bread, milk, eggs];
    const server = [...base, item('y', 'jam')];
    expect(words(mergeChecklistItems(base, local, server))).toEqual(['bread', 'milk', 'eggs', 'jam']);
  });

  it('an item added in the middle here stays after the item it followed', () => {
    const local = [milk, item('x', 'butter'), eggs, bread];
    const server = [milk, eggs, { ...bread, checked: true }];
    expect(shown(mergeChecklistItems(base, local, server))).toEqual(['milk', 'butter', 'eggs', '|', 'bread']);
  });

  it('every item keeps an id, and the server\'s ids are kept', () => {
    const merged = mergeChecklistItems(base, [...base, { text: 'no id yet', checked: false }], base)!;
    expect(merged.every(i => typeof i.id === 'string' && i.id.length > 0)).toBe(true);
    expect(merged.slice(0, 3).map(i => i.id)).toEqual(['m', 'e', 'b']);
    expect(new Set(merged.map(i => i.id)).size).toBe(merged.length);
  });

  it('a list an older app wrote (no ids) is matched by its words', () => {
    // This window gave the old list ids when it opened it; the server still
    // has the old list, changed by an older app: eggs ticked, jam added.
    const opened = withItemIds([{ text: 'milk', checked: false }, { text: 'eggs', checked: false }]);
    const local = [opened[0], opened[1], { id: 'x', text: 'butter', checked: false }];
    const server = [{ text: 'milk', checked: false }, { text: 'eggs', checked: true }, { text: 'jam', checked: false }];
    const merged = mergeChecklistItems(opened, local, server)!;
    expect(shown(merged)).toEqual(['milk', 'jam', 'butter', '|', 'eggs']);
    // The matched items keep the ids this window gave them.
    expect(merged[0].id).toBe(opened[0].id);
    expect(merged.find(i => i.text === 'eggs')!.id).toBe(opened[1].id);
  });

  it('two items with ids are never matched by their words', () => {
    // The other person removed "milk" and added another "milk"; here it was
    // removed too. Their new one stays.
    const server = [item('m2', 'milk'), eggs, bread];
    expect(words(mergeChecklistItems(base, [eggs, bread], server))).toEqual(['milk', 'eggs', 'bread']);
  });

  it('keeps fields of an item it does not know', () => {
    const server = [{ ...milk, due: '2027-01-01' } as ChecklistItem, eggs, bread];
    const merged = mergeChecklistItems(base, [{ ...milk, checked: true }, eggs, bread], server)!;
    expect(merged.find(i => i.id === 'm')).toMatchObject({ due: '2027-01-01', checked: true });
  });

  it('an item added on both sides under one id (a save of ours the server already has)', () => {
    const butter = item('x', 'butter');
    expect(words(mergeChecklistItems(base, [...base, butter], [...base, butter]))).toEqual(['milk', 'eggs', 'bread', 'butter']);
    expect(mergeChecklistItems(base, [...base, butter], [...base, { ...butter, text: 'salted butter' }])).toBeNull();
  });

  it('a long list merges quickly', () => {
    const long = Array.from({ length: 3000 }, (_, i) => item(`i${i}`, `item ${i}`));
    const local = [...long.slice(1), { ...long[0], checked: true }];
    const server = [...long, item('y', 'one more')];
    const started = Date.now();
    const merged = mergeChecklistItems(long, local, server)!;
    expect(Date.now() - started).toBeLessThan(500);
    expect(merged).toHaveLength(3001);
  });
});

describe('mergeChecklist', () => {
  const v = (over: Partial<ChecklistVersion> = {}): ChecklistVersion =>
    ({ title: 'Shopping', items: base, labels: ['home'], color: null, notebookId: null, ...over });

  it('the title, colour and notebook come from whichever side changed them', () => {
    const merged = mergeChecklist(v(), v({ title: 'Groceries' }), v({ color: '#fde', notebookId: 'nb' }))!;
    expect(merged).toMatchObject({ title: 'Groceries', color: '#fde', notebookId: 'nb' });
  });

  it('labels are added and removed as each side did', () => {
    const merged = mergeChecklist(v({ labels: ['home', 'weekly'] }), v({ labels: ['home', 'urgent'] }), v({ labels: ['home', 'weekly', 'shared'] }))!;
    expect(merged.labels).toEqual(['home', 'shared', 'urgent']);
  });

  it('both renaming it differently is a clash', () => {
    expect(mergeChecklist(v(), v({ title: 'A' }), v({ title: 'B' }))).toBeNull();
  });

  it('a clash in the items is a clash of the whole note', () => {
    expect(mergeChecklist(v(), v({ items: [{ ...milk, text: 'A' }, eggs, bread] }), v({ items: [{ ...milk, text: 'B' }, eggs, bread] })))
      .toBeNull();
  });
});
