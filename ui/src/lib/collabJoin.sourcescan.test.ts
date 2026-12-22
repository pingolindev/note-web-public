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
 * How the note window and its editor take a shared text's live session,
 * pinned in their source (these tests run without a DOM). The session joins
 * first (lib/collab, collab.join.test.ts); the window binds its editor only
 * then, and the editor takes the joined text in the transaction that binds it.
 * A session seeded and bound at once would show a reopened note's
 * text twice, and the window would save it so.
 */
const SRC = join(__dirname, '..');
/** Code, not prose: a comment must not satisfy a scan. */
const code = (path: string) => readFileSync(join(SRC, path), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
const MODAL = code('components/NoteModal.tsx');
const EDITOR = code('components/NoteEditor.tsx');

/** A function's source, from its `function <name>(` to the next function of the component. */
function fn(src: string, name: string): string {
  const at = src.search(new RegExp(`(async )?function ${name}\\(`));
  expect(at, `function ${name} not found`).toBeGreaterThanOrEqual(0);
  const next = src.slice(at + 1).search(/\n {2}(async )?function \w+\(/);
  return src.slice(at, next < 0 ? undefined : at + 1 + next);
}

describe('a shared text note in the note window', () => {
  it('is bound to its session only once the session has joined', () => {
    const open = fn(MODAL, 'openCollabSession');
    // A board's doc is the board's: bound at once.
    expect(open).toMatch(/if \(board\) \{\s*session\.connect\(\);\s*setCollabSessionSig\(session\);\s*return;\s*\}/);
    // A text note's: unbound (a new key unbinds the old one), then joined.
    expect(open).toContain('setCollabSessionSig(null);');
    expect(open).toContain('session.onReady(() => void joinSession(session, opened));');
    expect(open.match(/setCollabSessionSig\(session\)/g)).toHaveLength(1);
    // The only other place the window takes a session: once it has joined.
    expect(MODAL.match(/setCollabSessionSig\(session\)/g)).toHaveLength(2);
    expect(fn(MODAL, 'joinSession')).toMatch(/setCollabSessionSig\(session\);\s*\}\);\s*\}\s*$/);
  });

  it('joins on the text its words are based on, and puts what it holds beyond it on top', () => {
    const open = fn(MODAL, 'openCollabSession');
    expect(open).toContain("const opened = board ? '' : untrack(() => (again ? body() : base().snap.body));");
    expect(open).toContain('{ storedVersion }');
    const join = fn(MODAL, 'joinSession');
    expect(join).toContain('await loadCollabBinding();');
    expect(join).toContain('if (collabSession !== session) return;');
    expect(join).toContain('let step = joinedText(opened, untrack(body), session.getText());');
    expect(join).toContain('if (step.edit) session.setText(step.text);');
    // A clash keeps the typed words in a conflict copy, with the notice that
    // says so, and takes them out of the window only once the copy is kept;
    // otherwise both versions stay in the note.
    expect(join).toMatch(/const kept = await notesStore\.keepAsConflictCopy\(noteId, \{[^}]*body: typed/);
    expect(join).toContain('if (kept) setCopiedAway(true);');
    expect(join).toContain('if (kept && now === typed) step = { text: shared, edit: false, keepApart: null };');
    expect(join).toContain('step = { text: bothVersions(shared, step.keepApart), edit: true, keepApart: null };');
    // The shared text shown, no save scheduled for it: no edit of this window's.
    expect(join).not.toContain('scheduleSave');
  });

  it('records each live save in the shared text, and leaves a window gone live to its session', () => {
    expect(MODAL).toMatch(/if \(ok && !tracked && !board && !isChecklist\(\)\) \{[^}]*collabSessionSig\(\)\?\.markSaved\(row\.version\);/);
    expect(MODAL).toContain('if (ok && tracked && !board && againstBase()) {');
  });

  it('saves and sends its waiting snapshot as the page goes out of sight', () => {
    const at = MODAL.indexOf('const flushOnHide = () => {');
    expect(at).toBeGreaterThan(0);
    const flush = MODAL.slice(at, MODAL.indexOf('\n  };', at));
    expect(flush).toContain('if (dirty() && !readOnly() && !dropped) {');
    expect(flush).toContain('void saveNow();');
    expect(flush).toContain('collabSession?.flushSnapshot();');
    expect(MODAL).toContain("document.addEventListener('visibilitychange', onHidden);");
    expect(MODAL).toContain("window.addEventListener('pagehide', flushOnHide);");
  });

  it('stays a note without a session, saving as one, until it has joined', () => {
    expect(MODAL).toContain('const liveText = () => !isChecklist() && !isBoard() && collabSessionSig() !== null && collabConnected();');
  });
});

describe('the editor bound to a live text', () => {
  it('takes the live text in the transaction that binds it, as no edit and no undo step', () => {
    expect(EDITOR).toContain('const change = smallestChange(view.state.doc.toString(), yText.toString());');
    expect(EDITOR).toMatch(/view\.dispatch\(\{\s*\.\.\.\(change \? \{ changes: change \} : \{\}\),\s*effects: collabCompartment\.reconfigure\(yCollab\(yText, awareness\)\),\s*annotations: \[Transaction\.addToHistory\.of\(false\), boundToLiveText\.of\(true\)\],\s*\}\);/);
    // Reported to the window only when it shows other words.
    expect(EDITOR).toContain('if (text !== props.value || !update.transactions.some(tr => tr.annotation(boundToLiveText))) props.onChange(text);');
  });

  it('takes a binding out before another goes in', () => {
    expect(EDITOR).toMatch(/if \(bindingInView\) \{\s*view\?\.dispatch\(\{ effects: collabCompartment\.reconfigure\(\[\]\) \}\);\s*bindingInView = false;\s*\}/);
  });

  it('binds in the same task when the binding has loaded', () => {
    expect(EDITOR).toMatch(/const loaded = collabBindingNow\(\);\s*if \(loaded\) bind\(loaded\);\s*else void loadCollabBinding\(\)\.then\(bind, \(\) => \{\}\);/);
  });
});
