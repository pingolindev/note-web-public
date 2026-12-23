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

import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  addCard, joinBoard, loadBoard, metaPeopleForTests, newBoardState, OWNER_PERSON, readBoard, readPeople, renamePeople,
  setAssignee, setPeople,
} from './model';
import { legacyPersonId, noteRoster, personLabel, shareOfPerson, sharePerson } from './people';

const SAM_SHARE = '3f2c8f4e-9a51-4b8e-8d2a-6c1e0b7d5a90';
const KIM_SHARE = '9a0c7a18-5f4b-4d7e-8f0e-1c2b3d4e5f60';
const GONE_SHARE = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
const words = { owner: 'Owner', someone: 'Someone', numbered: (n: number) => `Person ${n}` };

/** Every value the board holds about people, as plain data: what anyone in the note can read. */
const everythingAbout = (doc: Y.Doc) => JSON.stringify(metaPeopleForTests(doc));

describe('who is in a note', () => {
  /**
   * The sharer gets the same answer whether someone declined, blocked them,
   * is waiting for a parent's approval, or has not acted yet (Note's rule,
   * share_by_email). So no one's device lists people from the owner's share
   * list: each person adds themselves when they open the board. Someone who
   * never opens it (whyever) is never listed, and someone who leaves by
   * themselves looks to everyone else as if they stayed.
   */
  it('is the owner, and each person who opened the board themselves; the owner\'s shares add no one', () => {
    const doc = loadBoard(newBoardState(['To do']));
    const roster = noteRoster('owner@example.test', [
      { id: SAM_SHARE, recipient_email: 'sam@example.test' },
      { id: KIM_SHARE, recipient_email: 'kim@example.test' },
    ]);
    setPeople(doc, { ownerName: 'Olive', shares: roster.shares });
    expect([...readPeople(doc).keys()]).toEqual([OWNER_PERSON]);
    // Sam opens the board; Kim never does (declined, blocked, held, or not yet: no one can tell).
    const sams = new Y.Doc();
    Y.applyUpdate(sams, Y.encodeStateAsUpdate(doc));
    joinBoard(sams, sharePerson(SAM_SHARE)!, 'Sam Lee');
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(sams));
    setPeople(doc, { ownerName: 'Olive', shares: roster.shares });
    const people = readPeople(doc);
    expect([...people.keys()]).toEqual([OWNER_PERSON, sharePerson(SAM_SHARE)!]);
    expect(people.get(sharePerson(SAM_SHARE)!)).toEqual({ name: 'Sam Lee', current: true, n: 2 });
    expect([...people.values()].map(p => personLabel(p, words))).toEqual(['Olive', 'Sam Lee']);
  });

  it('keys a person by their share, never by their address, and the owner\'s list says nothing else', () => {
    expect(sharePerson(SAM_SHARE.toUpperCase())).toBe(sharePerson(SAM_SHARE));
    expect(shareOfPerson(sharePerson(SAM_SHARE)!)).toBe(SAM_SHARE);
    expect(sharePerson('not a share')).toBeNull();
    expect(shareOfPerson(OWNER_PERSON)).toBeNull();
    const roster = noteRoster('owner@example.test', [{ id: SAM_SHARE, recipient_email: 'sam@example.test' }]);
    expect(roster.shares).toEqual([sharePerson(SAM_SHARE)]);
    expect(JSON.stringify(roster.shares)).not.toContain('@');
  });

  it('someone the owner takes off the note is no longer current; someone who leaves by themselves looks as if they stayed', () => {
    const doc = loadBoard(newBoardState(['To do']));
    joinBoard(doc, sharePerson(SAM_SHARE)!, 'Sam');
    joinBoard(doc, sharePerson(KIM_SHARE)!, '');
    // Kim turned the share away: the owner's list still has it, as it has every share.
    setPeople(doc, { ownerName: '', shares: [sharePerson(SAM_SHARE)!, sharePerson(KIM_SHARE)!] });
    expect(readPeople(doc).get(sharePerson(KIM_SHARE)!)).toEqual({ name: '', current: true, n: 3 });
    // The owner takes Sam off: the share is gone from the owner's list.
    setPeople(doc, { ownerName: '', shares: [sharePerson(KIM_SHARE)!] });
    expect(readPeople(doc).get(sharePerson(SAM_SHARE)!)).toEqual({ name: 'Sam', current: false, n: 2 });
    expect(personLabel(readPeople(doc).get(sharePerson(KIM_SHARE)!)!, words)).toBe('Person 3');
    expect(personLabel(readPeople(doc).get(OWNER_PERSON)!, words)).toBe('Owner');
  });

  it('someone who opened the board before the owner\'s device numbered them is "Someone" until then', () => {
    const doc = loadBoard(newBoardState(['To do']));
    joinBoard(doc, sharePerson(KIM_SHARE)!, '');
    expect(personLabel(readPeople(doc).get(sharePerson(KIM_SHARE)!)!, words)).toBe('Someone');
  });

  it('writing the same people again writes nothing', () => {
    const doc = loadBoard(newBoardState(['To do']));
    joinBoard(doc, sharePerson(SAM_SHARE)!, 'Sam');
    const roster = { ownerName: 'Olive', shares: [sharePerson(SAM_SHARE)!] };
    setPeople(doc, roster);
    let updates = 0;
    doc.on('update', () => updates++);
    setPeople(doc, roster);
    joinBoard(doc, sharePerson(SAM_SHARE)!, 'Sam');
    joinBoard(doc, sharePerson(SAM_SHARE)!, '');
    expect(updates).toBe(0);
  });

  /**
   * Boards from before kept each person's address, and keyed them by it: the
   * owner's device renames them to their shares, keeps the cards given to
   * them, and leaves no address in the board.
   */
  it('an older board\'s people lose their addresses and keep their cards', () => {
    const doc = loadBoard(newBoardState(['To do']));
    const meta = doc.getMap<unknown>('meta');
    const legacy = new Y.Map<unknown>();
    doc.transact(() => {
      meta.set('people', legacy);
      legacy.set(legacyPersonId('owner@example.test'), { name: 'owner@example.test', email: 'owner@example.test', current: true, owner: true });
      legacy.set(legacyPersonId('sam@example.test'), { name: 'sam@example.test', email: 'sam@example.test', current: true });
      legacy.set(legacyPersonId('left@example.test'), { name: 'left@example.test', email: 'left@example.test', current: false });
    });
    const card = addCard(doc, readBoard(doc).columns[0].id, 'Paint');
    setAssignee(doc, card, legacyPersonId('sam@example.test'), true);
    setAssignee(doc, card, legacyPersonId('owner@example.test'), true);
    // Nobody reads an address meanwhile.
    expect(JSON.stringify([...readPeople(doc).values()])).not.toContain('@');

    const roster = noteRoster('owner@example.test', [{ id: SAM_SHARE, recipient_email: 'sam@example.test' }]);
    renamePeople(doc, roster.renames);
    setPeople(doc, { ownerName: 'Olive', shares: roster.shares });
    expect(readBoard(doc).columns[0].cards[0].assignees.sort()).toEqual([OWNER_PERSON, sharePerson(SAM_SHARE)!].sort());
    expect(everythingAbout(doc)).not.toContain('@');
    expect([...readPeople(doc).keys()]).toEqual([OWNER_PERSON]);
  });
});
