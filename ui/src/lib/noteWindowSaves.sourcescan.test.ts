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
import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * How the note window saves, pinned in its source (these tests run without a
 * DOM): what lib/openNoteBase, lib/checklistMerge and lib/noteAccess decide
 * is what the window does.
 *
 * A save is checked against the version the edit was made on, except in a text
 * note whose live session is connected, and the window takes in a newer version.
 * A checklist has no live session, so without the check a shared one would save
 * over the other person's change. A note shared to read only
 * opens read only.
 */
const SRC = join(__dirname, '..');
/** Code, not prose: a comment must not satisfy a scan. */
const code = (path: string) => readFileSync(join(SRC, path), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
const MODAL = code('components/NoteModal.tsx');
const LIST = code('components/ChecklistNoteEditor.tsx');

/** The body of `const <name> = ...` up to the next top-level const of the component. */
function body(src: string, name: string): string {
  const at = src.indexOf(`const ${name} = `);
  expect(at, `\`const ${name}\` not found`).toBeGreaterThanOrEqual(0);
  const next = src.indexOf('\n  const ', at + 1);
  return src.slice(at, next < 0 ? undefined : next);
}

describe('the note window saves against the version its text came from', () => {
  it('decided by savesAgainstBase, never by whether someone else could be in the note', () => {
    // A board's people are written again when sharing changes, not at every change to any note.
    expect(MODAL).toContain('const liveShared = createMemo(() => liveNote()?.isShared ?? false);');
    expect(MODAL).toContain('() => [created(), showShare(), liveShared(), liveCount()] as const,');
    // A new board is written by lib/newNote boardWritten: a duplicate (madeWhole) at once.
    expect(MODAL).toMatch(/const written = \(snap: NoteSnap\) => isBoard\(\)\s*\? boardWritten\(snap, boardStart, madeWhole\)/);
    // A board's live session merges its board, but its saves still go against its base (lib/board).
    expect(MODAL).toContain("const liveText = () => !isChecklist() && !isBoard() && collabSessionSig() !== null && collabConnected();");
    expect(MODAL).toContain('const againstBase = () => savesAgainstBase({ checklist: isChecklist(), liveText: liveText() });');
    expect(body(MODAL, 'saveNow')).toContain('const tracked = againstBase();');
    expect(MODAL).not.toContain('const tracked = !canHaveCollaborators()');
    // The effect that takes in a newer version runs for every note but a live
    // text note, and a board, which merges a newer version in (its own effect).
    expect(MODAL).toMatch(/createEffect\(\(\) => \{\s*if \(board\) return;\s*if \(!againstBase\(\)\) \{/);
    expect(MODAL).not.toMatch(/createEffect\(\(\) => \{\s*if \(canHaveCollaborators\(\)\) return;/);
  });

  it('a checklist refused against a newer version is put together with it (lib/checklistMerge)', () => {
    const save = body(MODAL, 'saveNow');
    expect(save).toContain('mergeChecklist(versionOf(from.snap), versionOf(sent), versionOf(snapOfRow(theirs)))');
    expect(save).toMatch(/notesStore\.updateNote\(noteId, \{[\s\S]*?checklistItems: items,[\s\S]*?\}, false, basedOn, onConflict, 0, tracked \? cardOfSnap\(from\.snap\) : undefined\);/);
    expect(save).toContain('if (merged.snap) takeMerged(row.version, sent, merged.snap);');
  });

  it('a text note refused against a newer version is put together line by line (lib/noteMerge)', () => {
    const save = body(MODAL, 'saveNow');
    expect(save).toContain("const put = mergeNotes({ ...cardOfSnap(from.snap), noteType: 'text' }, cardOfSnap(sent), theirs);");
    expect(save).toMatch(/body: body\(\),[\s\S]*?\}, false, basedOn, onConflict, 0, tracked \? cardOfSnap\(from\.snap\) : undefined\);/);
    expect(body(MODAL, 'takeMerged')).toContain('if (!isChecklist()) {');
  });

  it('a save that went in with more than the window sent is shown, a conflict copy is not taken for one', () => {
    const save = body(MODAL, 'saveNow');
    expect(save).toContain('!merged.snap && !dirty() && holdsEdit(row, from.snap, sent)');
    expect(body(MODAL, 'holdsEdit')).toContain('return !!put && sameSnap(snapOfText(put, sent), now);');
  });

  it('every list the window holds has ids, and new rows get one', () => {
    expect(MODAL).toContain('const initialItems: ChecklistItem[] = isChecklist() ? withItemIds(rowItems(props.note)) : [];');
    expect(body(MODAL, 'takeRow')).toContain('withItemIds(rowItems(n))');
    expect(LIST.match(/\{ id: newItemId\(\), text: '', checked: false \}/g)).toHaveLength(2);
    expect(LIST).not.toMatch(/\{ text: '', checked: false \}/);
  });

  it('a list changed from outside clears the undo steps and keeps the caret with its item', () => {
    expect(LIST).toMatch(/createEffect\(on\(\(\) => props\.items, \(items\) => \{\s*if \(items === handedUp\) return;/);
    expect(LIST).toContain('setUndoStack([]);');
    expect(LIST).toContain('const at = items.findIndex(it => it.id === caret!.id);');
    // A drop on a list that changed under the drag moves nothing.
    expect(LIST).toContain('if (props.items !== d.items) return;');
  });
});

describe('a note shared to read only opens read only (lib/noteAccess)', () => {
  it('the window asks the store, and saves nothing', () => {
    expect(MODAL).toContain('const readOnly = () => notesStore.isReadOnly(noteId);');
    expect(body(MODAL, 'scheduleSave')).toMatch(/const scheduleSave = \(\) => \{\s*if \(readOnly\(\)\) return;/);
    expect(body(MODAL, 'saveNow')).toContain('if (readOnly()) return;');
    expect(body(MODAL, 'handlePaste')).toContain('if (readOnly()) return;');
  });

  it('title, text, list, tools and files are read only', () => {
    expect(MODAL).toContain('readOnly={readOnly()}\n            onInput={titleInput}');
    // Title, text, list and board.
    expect(MODAL.match(/readOnly=\{readOnly\(\)\}/g)?.length).toBe(4);
    expect(MODAL).toContain('<Show when={!isChecklist() && !isBoard() && !readOnly()}>');
    expect(MODAL).toContain('<Show when={isBoard() && !readOnly()}>');
    expect(MODAL).toContain('<Show when={isChecklist() && !readOnly()}>');
    expect(MODAL).toContain("<Show when={tool() === 'colour' && !readOnly()}>");
    expect(MODAL).toContain("<Show when={tool() === 'labels' && !readOnly()}>");
    expect(MODAL).toMatch(/imagesAllowed: \(\) => receivedImagesStore\.shown\(props\.note\),\s*readOnly,/);
    expect(body(LIST, 'update')).toMatch(/const update = \([^)]*\) => \{\s*if \(props\.readOnly\) return;/);
    const store = code('lib/attachmentStore.ts');
    expect(store).toContain('if (files.length === 0 || readOnly()) return [];');
    expect(store).toMatch(/const remove = async \(attId: string\): Promise<boolean> => \{\s*if \(readOnly\(\)\) return false;/);
    expect(store).toContain('if (!key || readOnly()) return;');
    for (const file of ['components/AttachmentButton.tsx', 'components/AttachmentViewer.tsx', 'components/PdfViewer.tsx']) {
      expect(code(file), file).toContain('store.readOnly()');
    }
  });

  it('the text editor takes no input, and its widgets change nothing', () => {
    const editor = code('components/NoteEditor.tsx');
    expect(editor).toContain('const access = (readOnly: boolean) => (readOnly ? [EditorState.readOnly.of(true), EditorView.editable.of(false)] : []);');
    expect(editor).toContain('accessCompartment.of(access(!!props.readOnly)),');
    expect(code('lib/markdownDecorations.ts')).toContain('if (this.view.state.readOnly) return;');
    expect(code('lib/tableField.ts')).toContain('if (!at || view.state.readOnly) { this.close(); return; }');
    expect(code('lib/tableField.ts')).toContain('if (!this.place || this.view.state.readOnly) return;');
    expect(code('lib/inlineImageField.ts')).toContain('if (view.state.readOnly) return;');
  });

  it('a reader looks at the edit lock and never takes it', () => {
    expect(MODAL).toMatch(/if \(readOnly\(\)\) \{\s*checkLock\(\);\s*lockPoll = setInterval\(checkLock, 5_000\);\s*return;\s*\}/);
  });
});
