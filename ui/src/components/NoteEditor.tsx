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
 * CodeMirror 6 markdown editor with Obsidian-style live preview.
 *
 * Markdown syntax is hidden by default: decorations render bold, italic,
 * headers, lists, checkboxes, code blocks inline. When the cursor moves
 * to a line, the raw markdown is revealed for that line only.
 *
 * Toggle "Show markdown" to see raw syntax everywhere.
 */

import { t } from '../lib/i18n';
import { Component, onMount, onCleanup, createEffect, on } from 'solid-js';
import { EditorState, StateEffect, StateField, RangeSetBuilder, Compartment, Transaction, Annotation } from '@codemirror/state';
import { EditorView, drawSelection, Decoration, DecorationSet, ViewPlugin, ViewUpdate, WidgetType, keymap } from '@codemirror/view';
import { markdown, markdownLanguage, insertNewlineContinueMarkupCommand, deleteMarkupBackward } from '@codemirror/lang-markdown';
import { LanguageDescription } from '@codemirror/language';

// Hand-picked code-fence languages, instead of @codemirror/language-data
// That package's `languages` array eagerly imports LanguageDescription
// metadata for ~80 languages (and pulls a sizable transitive footprint
// into the NoteEditor chunk) even though the parsers themselves are
// lazy. Most of those (Brainfuck, COBOL, ECL, Crystal, etc.) are pure
// dead weight for a notes app.
//
// The set below covers the common "tech notes" cases. Each entry's
// `load` is a dynamic import, so an unused language never reaches the
// browser; Vite emits one chunk per parser, lazy-loaded on first render
// of a matching code fence.
const codeLanguages: LanguageDescription[] = [
  LanguageDescription.of({ name: 'javascript', alias: ['js', 'jsx'], extensions: ['js', 'jsx'], load: () => import('@codemirror/lang-javascript').then(m => m.javascript()) }),
  LanguageDescription.of({ name: 'typescript', alias: ['ts', 'tsx'], extensions: ['ts', 'tsx'], load: () => import('@codemirror/lang-javascript').then(m => m.javascript({ typescript: true, jsx: true })) }),
  LanguageDescription.of({ name: 'python', alias: ['py'], extensions: ['py'], load: () => import('@codemirror/lang-python').then(m => m.python()) }),
  LanguageDescription.of({ name: 'rust', alias: ['rs'], extensions: ['rs'], load: () => import('@codemirror/lang-rust').then(m => m.rust()) }),
  LanguageDescription.of({ name: 'go', extensions: ['go'], load: () => import('@codemirror/lang-go').then(m => m.go()) }),
  LanguageDescription.of({ name: 'java', extensions: ['java'], load: () => import('@codemirror/lang-java').then(m => m.java()) }),
  LanguageDescription.of({ name: 'cpp', alias: ['c++', 'c', 'cxx', 'h'], extensions: ['cpp', 'cxx', 'cc', 'c', 'h', 'hpp'], load: () => import('@codemirror/lang-cpp').then(m => m.cpp()) }),
  LanguageDescription.of({ name: 'php', extensions: ['php'], load: () => import('@codemirror/lang-php').then(m => m.php()) }),
  LanguageDescription.of({ name: 'sql', extensions: ['sql'], load: () => import('@codemirror/lang-sql').then(m => m.sql()) }),
  LanguageDescription.of({ name: 'json', extensions: ['json'], load: () => import('@codemirror/lang-json').then(m => m.json()) }),
  LanguageDescription.of({ name: 'yaml', alias: ['yml'], extensions: ['yaml', 'yml'], load: () => import('@codemirror/lang-yaml').then(m => m.yaml()) }),
  LanguageDescription.of({ name: 'xml', extensions: ['xml'], load: () => import('@codemirror/lang-xml').then(m => m.xml()) }),
  LanguageDescription.of({ name: 'html', extensions: ['html', 'htm'], load: () => import('@codemirror/lang-html').then(m => m.html()) }),
  LanguageDescription.of({ name: 'css', extensions: ['css'], load: () => import('@codemirror/lang-css').then(m => m.css()) }),
];
import { defaultKeymap, history, historyKeymap, undo, redo } from '@codemirror/commands';
import { indentSpec } from '../lib/listIndent';
import { syntaxHighlighting, HighlightStyle, codeFolding, foldKeymap } from '@codemirror/language';
import { foldCaretGutter } from '../lib/foldGutter';
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { tags } from '@lezer/highlight';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import { sanitizeHtml } from '../lib/sanitizeHtml';
import { settingsStore, EditorMode } from '../stores/settings';
import { markdownEscaper } from '../lib/markdownEscaper';
import { notebooksStore } from '../stores/notebooks';
import { resolveMode } from '../lib/editorModeOverrides';
// y-codemirror.next pulls in yjs + y-protocols (~150 kB). Lazy
// load it only when this editor is bound to a Y.Text (i.e. only
// inside NoteModal's collab session). The notes-grid composer
// never collaborates, so the cost should never reach those users.
import { collabBindingNow, loadCollabBinding, type YCollab } from '../lib/collabBinding';
import { smallestChange } from '../lib/textChange';

/** The live text put in as the editor is bound to it (below): no edit of anyone's. */
const boundToLiveText = Annotation.define<boolean>();

// Syntax highlight theme for code blocks
const codeHighlightStyle = HighlightStyle.define([
  { tag: tags.keyword, color: '#c678dd' },
  { tag: tags.string, color: '#98c379' },
  { tag: tags.number, color: '#d19a66' },
  { tag: tags.bool, color: '#d19a66' },
  { tag: tags.null, color: '#d19a66' },
  { tag: tags.comment, color: '#7f848e', fontStyle: 'italic' },
  { tag: tags.function(tags.variableName), color: '#61afef' },
  { tag: tags.typeName, color: '#e5c07b' },
  { tag: tags.className, color: '#e5c07b' },
  { tag: tags.definition(tags.variableName), color: '#e06c75' },
  { tag: tags.propertyName, color: '#e06c75' },
  { tag: tags.operator, color: '#56b6c2' },
  { tag: tags.punctuation, color: '#abb2bf' },
  { tag: tags.bracket, color: '#abb2bf' },
  { tag: tags.meta, color: '#abb2bf' },
  { tag: tags.tagName, color: '#e06c75' },
  { tag: tags.attributeName, color: '#d19a66' },
  { tag: tags.attributeValue, color: '#98c379' },
  { tag: tags.regexp, color: '#98c379' },
  // No colour for escapes: with "Interpret markdown" off every typed block
  // marker is stored as `\#`, and tinting the `#` cyan would make a literal
  // character look like syntax in the one mode that promises it is text.
  { tag: tags.self, color: '#e06c75' },
]);

export interface EditorHandle {
  wrapSelection: (before: string, after: string) => void;
  /** Toggle or replace a block style on the caret's line. */
  toggleLinePrefix: (kind: LinePrefixKind) => void;
  /** Open a fenced code block, or close an empty one without nesting fences. */
  toggleCodeBlock: () => void;
  /** Step the caret line's heading level 1→2→…→6→none→1. */
  cycleHeading: () => void;
  /** Put a `---` thematic break on its own line below the caret. */
  insertDivider: () => void;
  /** An empty two-column table on lines of its own, the caret in its first
   *  header cell (lib/tablePaste). */
  insertTable: () => void;
  /** Indent (1) or outdent (-1) the selected lines, as Tab / Shift-Tab do. */
  indent: (dir: 1 | -1) => void;
  /** Put the caret in the editor (a new note opens ready to type in). */
  focus: () => void;
  /** Wrap the selection as a link, leaving the URL selected to type over. */
  insertLink: () => void;
  undo: () => void;
  redo: () => void;
  /** Replace the whole document (draft restore after a crash). Dispatches a
   *  normal change, so onChange fires and, on a collab note, the edit
   *  propagates through the Yjs binding like any keystroke. */
  setContent: (text: string) => void;
  /** Put one of the note's images in its text, on its own line below the
   *  caret (lib/inlineImages). */
  insertImage: (id: string, name: string) => void;
  /** Take an attachment's images out of the text (the file was deleted). */
  removeImage: (id: string) => void;
}

export type ActiveEditorStyles = ActiveInlineStyles & ActiveLinePrefixStyles & {
  codeBlock: boolean;
  link: boolean;
};

interface Props {
  value: string;
  onChange: (value: string) => void;
  /** The note being edited, when there is one. Only a saved note can carry a
   *  mode pin: the composer's note has no id until it is first saved, so it
   *  always follows the global. */
  noteId?: string;
  placeholder?: string;
  onReady?: (handle: EditorHandle) => void;
  /** Fired when the caret's active inline or block styles change, which drives the
   *  toolbar's pressed-state highlighting. */
  onStylesChange?: (styles: ActiveEditorStyles) => void;
  /** When provided, bind editor text to this Y.Text via y-codemirror.next. */
  yText?: import('yjs').Text;
  /** y-protocols/awareness instance for presence. Optional. */
  awareness?: any;
  /** The note's images the text shows, by attachment id (lib/inlineImageField). */
  inlineImages?: Record<string, InlineImageSource>;
  /** An image in the text was tapped. */
  onOpenImage?: (id: string) => void;
  /** Shown, never edited: a note shared with this reader to read only (lib/noteAccess). */
  readOnly?: boolean;
}



// Decoration logic lives in lib/markdownDecorations.ts so it can be unit
// tested, see the note at the top of that file.
import {
  MathWidget, blockScanCache, blockScanOf, buildDecorations, atomicRangesOf, visibleCharsBetween, caretSnapAnchor,
  revealLineExtension, revealLineOf, revealSelectedLinesFacet, sameSelectedLines,
} from '../lib/markdownDecorations';
import { selectionTheme } from '../lib/editorSelectionTheme';
import { lineStartDrag } from '../lib/lineStartDrag';
import { toggleInlineMarker, activeInlineStyles, pendingExitField, pendingExitEffect, type ActiveInlineStyles } from '../lib/inlineToggle';
import { touchesMarkdownLink } from '../lib/blockToolbar';
import {
  activeLinePrefixStyles,
  cycleHeadingEdit,
  mapLinePrefixPosition,
  toggleLinePrefix,
  type ActiveLinePrefixStyles,
  type LinePrefixEdit,
  type LinePrefixKind,
} from '../lib/linePrefix';
import { typedMarkerField } from '../lib/typedMarker';
import { inlineImageExtension, inlineImageOpen, setInlineImageSources, type InlineImageSource } from '../lib/inlineImageField';
import { tableEnterSpec, tableTabNext, tableTabPrev } from '../lib/tableEditing';
import { atDrawnTableEdge, tableExtension } from '../lib/tableField';
import { EMPTY_TABLE, insertTableSpec, tableFromPaste } from '../lib/tablePaste';
import { INLINE_IMAGE_LINE, inlineImageRef } from '../lib/inlineImages';
import { closingFenceDedupSpec } from '../lib/fenceDedup';
import { previewBackspaceSpec, imeVisibleRemapSpec, misplacedInsertSpec, bulletFlipGuardSpec, newlineSplitGuardSpec, onlyHiddenBetween } from '../lib/previewBackspace';
import { createValueSync } from '../lib/editorValueSync';
import { linkClicks } from '../lib/linkOpen';

// --- Toolbar state ---

/** Inside a code or math block a line is literal text: nothing in it is a marker. */
function isLiteralLine(doc: EditorState['doc'], lineNumber: number): boolean {
  const scan = blockScanOf(doc);
  return scan.codeBlockLines.has(lineNumber) || scan.mathBlockLines.has(lineNumber);
}

/**
 * Apply a block style to the head's line, carrying both ends of the selection
 * with it. On a literal line a press changes nothing: a line style means nothing
 * there, and it could only eat a `#`, stack markers or break a fence.
 */
function applyLineEdit(view: EditorView, edit: (lineText: string) => LinePrefixEdit): void {
  const { anchor, head } = view.state.selection.main;
  const line = view.state.doc.lineAt(head);
  if (!isLiteralLine(view.state.doc, line.number)) {
    const change = edit(line.text);
    view.dispatch({
      changes: { from: line.from + change.from, to: line.from + change.to, insert: change.insert },
      selection: {
        anchor: mapLinePrefixPosition(change, line.from, anchor),
        head: mapLinePrefixPosition(change, line.from, head),
      },
      userEvent: 'input.format',
    });
  }
  view.focus();
}

/** What the toolbar shows for `state`: the caret's inline styles and its line's block styles. */
function activeEditorStyles(state: EditorState): ActiveEditorStyles {
  const selection = state.selection.main;
  const exitAt = state.field(pendingExitField, false) ?? null;
  const inlineStyles = exitAt !== null
    ? activeInlineStyles(
        selection.empty && Math.abs(selection.head - exitAt) <= 4
          ? EditorState.create({ doc: state.doc, selection: { anchor: exitAt } })
          : state)
    : activeInlineStyles(state);
  const line = state.doc.lineAt(selection.head);
  const fromLine = state.doc.lineAt(selection.from);
  const toLine = state.doc.lineAt(selection.to);
  return {
    ...inlineStyles,
    ...activeLinePrefixStyles(isLiteralLine(state.doc, line.number) ? '' : line.text),
    codeBlock: blockScanOf(state.doc).codeBlockLines.has(line.number),
    // The same test `insertLink` makes, so a lit button means a press is refused.
    link: fromLine.number === toLine.number
      && touchesMarkdownLink(fromLine.text, selection.from - fromLine.from, selection.to - fromLine.from),
  };
}

// --- Commands ---

/** Toggle the `[ ]`/`[x]` on the current line. If the line isn't already
 *  a checklist item, prepend `- [ ] `. Bound to Mod-Enter. */
function toggleCheckbox(view: EditorView): boolean {
  const { head } = view.state.selection.main;
  const line = view.state.doc.lineAt(head);
  const text = line.text;
  const checked = text.match(/^(\s*)- \[x\] /);
  if (checked) {
    view.dispatch({
      changes: { from: line.from + checked[1].length, to: line.from + checked[0].length, insert: '- [ ] ' },
    });
    return true;
  }
  const unchecked = text.match(/^(\s*)- \[ \] /);
  if (unchecked) {
    view.dispatch({
      changes: { from: line.from + unchecked[1].length, to: line.from + unchecked[0].length, insert: '- [x] ' },
    });
    return true;
  }
  // Not a checklist item yet, so promote it.
  const indent = text.match(/^\s*/)?.[0] ?? '';
  view.dispatch({
    changes: { from: line.from + indent.length, to: line.from + indent.length, insert: '- [ ] ' },
    selection: { anchor: head + 6 },
  });
  return true;
}

/**
 * Enter inside a list.
 *
 * `nonTightLists: false` is what makes pressing Enter twice end a list.
 * CodeMirror's DEFAULT behaviour on an empty item of a tight two-item list
 * is documented as "insert a blank line above that item, starting a
 * non-tight list". That is spec-aware, and not remotely what anyone
 * pressing Enter twice means. It produces `"- item\n\n- "`: a blank line
 * and an orphan marker the user then has to delete by hand. Every other
 * markdown editor, Obsidian included, deletes the marker and ends the list,
 * which is what this flag selects.
 */
const continueMarkup = insertNewlineContinueMarkupCommand({ nonTightLists: false });

// Editor mode state: regular | markdown | preview
const editorModeEffect = StateEffect.define<EditorMode>();
const editorModeField = StateField.define<EditorMode>({
  create: () => settingsStore.settings().editorMode,
  update(value, tr) {
    for (const e of tr.effects) {
      if (e.is(editorModeEffect)) return e.value;
    }
    return value;
  },
});

/** Build the block-replace decorations for `$$…$$` math blocks.
 *  Block decorations cannot be provided through a ViewPlugin facet
 *  (CodeMirror throws "Block decorations may not be specified via
 *  plugins" during layout), so they live in their own StateField
 *  whose `provide` wires the decoration set directly into the
 *  EditorView.decorations facet.
 *
 *  In markdown mode this returns Decoration.none (raw source).
 *  In hybrid mode, the math block containing the cursor is left
 *  un-replaced so the user can edit the LaTeX source; other math
 *  blocks render as KaTeX widgets. In preview mode, every math
 *  block renders via widget regardless of cursor position. */
function buildMathBlockDecorations(state: EditorState): DecorationSet {
  const mode = state.field(editorModeField);
  if (mode === 'markdown') return Decoration.none;
  const doc = state.doc;
  // The line being edited, if any: see nextRevealLine.
  const revealed = revealLineOf(state);
  const cursorLine = revealed ?? -1;
  const revealCursorLine = mode === 'hybrid' && revealed !== null;

  const builder = new RangeSetBuilder<Decoration>();
  let inMathBlock = false;
  let blockStart = 0;
  let mathContent: string[] = [];
  for (let i = 1; i <= doc.lines; i++) {
    const text = doc.line(i).text;
    if (inMathBlock) {
      if (/^\$\$\s*$/.test(text)) {
        // Close fence: flush the block. Off-cursor blocks get a
        // block-replace widget covering `$$\nLaTeX\n$$\n` (the trailing
        // newline is included so the widget consumes the whole block +
        // its closer; spans the line break after the closer when not
        // the final line, otherwise stops at closer line end).
        const cursorInThisBlock = revealCursorLine
          && cursorLine >= blockStart && cursorLine <= i;
        if (!cursorInThisBlock) {
          const openerLine = doc.line(blockStart);
          const to = i < doc.lines ? doc.line(i + 1).from : doc.line(i).to;
          builder.add(openerLine.from, to, Decoration.replace({
            widget: new MathWidget(mathContent.join('\n'), true),
            block: true,
          }));
        }
        inMathBlock = false;
        mathContent = [];
      } else {
        mathContent.push(text);
      }
      continue;
    }
    if (/^\$\$\s*$/.test(text)) {
      blockStart = i;
      inMathBlock = true;
      mathContent = [];
    }
  }
  return builder.finish();
}

const mathBlockDecorationsField = StateField.define<DecorationSet>({
  create: state => buildMathBlockDecorations(state),
  update(value, tr) {
    const modeChanged =
      tr.startState.field(editorModeField) !== tr.state.field(editorModeField);
    // Recompute on doc change, a cursor move that changes LINE (crossing into
    // or out of a math block reveals/hides the widget), or a mode flip.
    //
    // Not on bare `tr.selection`: that is set by every arrow key, including
    // moves within one line, and buildMathBlockDecorations walks the whole
    // document: about 2.45ms per keypress on a 20,000-line note, on a
    // desktop. Being a StateField it runs inside `state.update()`, ahead of
    // everything else in the frame.
    //
    // Line granularity is what the output actually depends on: the widget is
    // revealed by the cursor being *in* a math block, and a block is a run of
    // whole lines. Unlike the inline decorations this cannot be viewport-scoped
    // Block decorations must come from a StateField, which has no view.
    //
    // The revealed line changes with the cursor's line and with focus (see
    // nextRevealLine), and only then.
    const revealMoved = revealLineOf(tr.startState) !== revealLineOf(tr.state);
    if (tr.docChanged || revealMoved || modeChanged) {
      return buildMathBlockDecorations(tr.state);
    }
    return value;
  },
  provide: f => EditorView.decorations.from(f),
});

// On Android Chrome >=126 CodeMirror drives the IME through the
// EditContext API and feeds it the raw document text
// (state.doc.sliceString in EditContextManager), markers included. The
// keyboard's prediction engine literally reads `**bold** ~~gone~~`, word
// recomposition thinks hidden syntax is part of the word, and deletes
// target characters the user cannot see. No hook filters that text, so
// EditContext is disabled: the classic contenteditable path derives IME
// text from the DOM, where replace decorations leave only visible text.
// (With EditContext, IME selection offsets match literal marker counts:
// italic *x| reports 2, bold **x| reports 3; the DOM contains neither.)
(EditorView as unknown as { EDIT_CONTEXT: boolean }).EDIT_CONTEXT = false;

/** No-op effect whose only job is to force a real view update; an empty
 *  dispatch may not deliver one, and the coverage check below can only
 *  run inside an update. */
const decoPingEffect = StateEffect.define<null>();

/** Indent / outdent the selected lines (lib/listIndent). Consumes Tab as
 *  indentMore did, whether or not a line moved, except in a read-only editor. */
function runIndent(view: EditorView, dir: 1 | -1): boolean {
  if (view.state.readOnly) return false;
  const spec = indentSpec(view.state, dir);
  if (spec) view.dispatch(spec);
  return true;
}

const livePreviewPlugin = ViewPlugin.fromClass(
  class {
    decorations!: DecorationSet;
    atomic!: DecorationSet;
    builtFrom = 0;
    builtTo = 0;
    builtMode: EditorMode | null = null;
    constructor(view: EditorView) {
      this.rebuild(view);
    }
    rebuild(view: EditorView) {
      this.builtMode = view.state.field(editorModeField);
      this.decorations = buildDecorations(view, view.state.field(editorModeField));
      this.atomic = atomicRangesOf(this.decorations);
      const vr = view.visibleRanges;
      this.builtFrom = vr.length ? vr[0].from : 0;
      this.builtTo = vr.length ? vr[vr.length - 1].to : 0;
      // A build during a relayout (mode switch + keyboard) can see a
      // collapsed or partial viewport (e.g. only line 2 in range,
      // leaving line 1 permanently raw); the coverage check above only
      // runs inside a later update, and with no interaction none may
      // come. When the built span covers less than the current
      // viewport, schedule one ping dispatch, a guaranteed real update
      // in which the coverage check re-runs against the settled layout.
      const vp = view.viewport;
      if (this.builtTo - this.builtFrom < vp.to - vp.from || !vr.length) {
        setTimeout(() => {
          try { view.dispatch({ effects: decoPingEffect.of(null) }); } catch { /* view gone */ }
        }, 80);
      }
    }
    update(update: ViewUpdate) {
      const modeChanged =
        update.state.field(editorModeField) !== update.startState.field(editorModeField);
      // Coverage: a rebuild that ran while a relayout (mode switch, the
      // keyboard) had part of the doc outside visibleRanges leaves those
      // lines permanently undecorated if nothing else changes, the
      // viewport can re-expand without another viewportChanged-flagged
      // update reaching us, leaving a line raw until any caret move.
      // Rebuild whenever the viewport exceeds what the last build covered.
      const uncovered = update.view.visibleRanges.some(
        r => r.from < this.builtFrom || r.to > this.builtTo);
      // Backstop: whatever race made us miss a transition (for example a
      // hybrid-shaped set left under a preview field, healed only by a caret
      // move), a set built under a different mode than the current field is
      // stale by definition.
      const modeStale = this.builtMode !== update.state.field(editorModeField);
      if (update.docChanged || update.viewportChanged || modeChanged || uncovered || modeStale) {
        this.rebuild(update.view);
        return;
      }
      // A selection change only matters when it changes the lines hybrid mode
      // reveals (nextRevealLine, selectedLinesOf), which a focus change does
      // too. Nothing else here depends on where within a line the cursor sits.
      // Rebuilding on every move along a line (every left/right arrow, every
      // character typed) would redo the whole decoration set for no visible
      // change.
      if (revealLineOf(update.startState) !== revealLineOf(update.state)
        || !sameSelectedLines(update.startState, update.state)) {
        this.rebuild(update.view);
      }
    }

    /**
     * Drop the cached scan when the editor goes away.
     *
     * The cache holds a reference to the document's `Text`, which IS the note's
     * plaintext. Keeping it after the editor closes would leave one note's
     * decrypted content reachable for no reason: the cache exists to make
     * cursor movement cheap while editing, not to outlive the editor.
     */
    destroy() {
      blockScanCache.doc = null;
      blockScanCache.scan = null;
    }
  },
  {
    decorations: v => v.decorations,
    provide: (plugin) =>
      EditorView.atomicRanges.of((view) => view.plugin(plugin)?.atomic ?? Decoration.none),
  }
);

const NoteEditor: Component<Props> = (props) => {
  let containerRef: HTMLDivElement | undefined;
  let view: EditorView | undefined;
  /** The mode this editor is actually in: the note's pin if it has one, the
   *  global default otherwise. Reactive in both: flipping the global moves
   *  every un-pinned note, and pinning moves just this one. */
  const effectiveMode = (): EditorMode =>
    resolveMode(notebooksStore.editorModes(), props.noteId, settingsStore.settings().editorMode);
  // Compartment that holds the yCollab extension. Empty until the
  // lazy import resolves; reconfigured to the real extension once
  // y-codemirror.next is available.
  const collabCompartment = new Compartment();
  // A note shared with this reader to read only (lib/noteAccess): no caret,
  // no keyboard, and no widget edits it (each checks `state.readOnly`). The
  // text still follows the note: a live session's changes and a newer
  // version taken in are dispatched, not typed.
  const accessCompartment = new Compartment();
  const access = (readOnly: boolean) => (readOnly ? [EditorState.readOnly.of(true), EditorView.editable.of(false)] : []);

  // An active IME composition wedges everything a toolbar action does:
  // CodeMirror defers decoration changes around the composition, and Gboard
  // can hold an empty composition open (type + backspace), so a toggle
  // dispatched into it renders its markers raw, and stays raw while the
  // composition lives. Blur/refocus commits the composition (standard Android
  // IME behavior) before the action dispatches.
  const settleComposition = () => {
    if (view && view.composing) {
      view.contentDOM.blur();
      view.focus();
    }
  };

  /**
   * Wrap (or toggle) the selection in a pair of markers.
   *
   * Shared by the `props.onReady` handle and the KEYMAP: the modal's toolbar
   * advertises `title="Bold (Ctrl+B)"` and `title="Italic (Ctrl+I)"`, and the
   * keymap below binds them. Binding the shortcut to the same function the
   * button calls is the only way the two cannot drift: a separate keymap
   * implementation would be another subsystem with its own idea of what a
   * toggle is, which is precisely the class of inconsistency inlineToggle.ts
   * and the pairing parser exist to end.
   */
  const wrapSelection = (before: string, after: string) => {
    if (!view) return;
    settleComposition();
    // Symmetric markers (B/I/S/code) toggle: a second press closes or
    // unwraps instead of stacking a fresh pair, see inlineToggle.ts for
    // the decision table and its scenario tests.
    if (before === after) {
      const spec = toggleInlineMarker(view.state, before);
      if (spec) {
        view.dispatch(spec);
        // Any toggle can leave the caret against a hidden closer (the
        // exit's past-closer position, or a pair-removal's anchor right
        // after a run), positions the DOM cannot hold: the browser
        // re-parks the caret inside the cluster and the next word
        // re-enters the style. When the post-dispatch anchor touches
        // hidden syntax, arm the pending exit so typing lands where the
        // toggle put it.
        const head = view.state.selection.main.head;
        const line = view.state.doc.lineAt(head);
        const fakeA = {
          state: view.state,
          visibleRanges: [{ from: line.from, to: line.to }],
        } as never;
        const atomicA = atomicRangesOf(buildDecorations(fakeA, 'preview'));
        let touches = false;
        atomicA.between(Math.max(0, head - 4), head, (_f, t) => {
          if (t === head) { touches = true; return false; }
        });
        if (touches) view.dispatch({ effects: pendingExitEffect.of(head) });
        view.focus();
        return;
      }
    }
    const { from, to } = view.state.selection.main;
    const selected = view.state.sliceDoc(from, to);
    view.dispatch({
      changes: { from, to, insert: before + selected + after },
      selection: { anchor: from + before.length, head: from + before.length + selected.length },
    });
    view.focus();
  };

  onMount(() => {
    const state = EditorState.create({
      doc: props.value,
      extensions: [
        // `addKeymap: false`: our Enter must be the only Enter.
        //
        // `markdown()` otherwise pushes `Prec.high(keymap.of(markdownKeymap))`,
        // and that keymap binds Enter to the DEFAULT
        // `insertNewlineContinueMarkup`. High precedence beats the plain
        // `keymap.of([...])` below, so inside any list or quote the app's own
        // Enter handler would never run: not the table-row insert, not the
        // preview prefix guard, and not the `nonTightLists: false` command
        // that ends a list.
        // The markdown Backspace is re-added by hand further down.
        markdown({ base: markdownLanguage, codeLanguages, addKeymap: false }),
        // Preview Backspace runs as a transaction filter, not a keymap: Android
        // IMEs delete via beforeinput/deleteContentBackward, which never
        // reaches keymap bindings: a keymap-only version would work with
        // synthetic key events and do nothing under Gboard. The filter sees
        // every deletion regardless of origin and recomputes the intended edit
        // from the start state (see lib/previewBackspace.ts).
        EditorState.transactionFilter.of((tr) => {
          if (!tr.docChanged) return tr;
          if (tr.startState.field(editorModeField) !== 'preview') return tr;
          if (!tr.startState.selection.main.empty) return tr;
          // A toolbar toggle-off is a bare deletion ending at the caret, the
          // very shape the gate below reads as a Backspace. It is a deliberate
          // marker edit, and it already says exactly what to remove.
          if (tr.isUserEvent('input.format')) return tr;
          // Not only `delete.backward`: Gboard's deletes, especially around
          // an active composition, reach CodeMirror as DOM-diff edits that
          // classify as generic input, not as the delete command. Gate on the
          // shape instead: exactly one removed range, nothing inserted,
          // ending at the caret. Plain visible-text deletes fall through the
          // ladder unchanged, so the broad gate is safe.
          let imeReplace: Array<{ fromA: number; toA: number; inserted: string }> | null = null;
          if (!tr.isUserEvent('delete.backward')) {
            let ranges = 0, pureDelete = true, endsAtCaret = false;
            const head = tr.startState.selection.main.head;
            const collected: Array<{ fromA: number; toA: number; inserted: string }> = [];
            tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
              ranges += 1;
              if (inserted.length > 0 || toA <= fromA) pureDelete = false;
              if (toA === head) endsAtCaret = true;
              collected.push({ fromA, toA, inserted: inserted.toString() });
            });
            if (ranges !== 1 || !pureDelete || !endsAtCaret) {
              // Not a bare backspace. Gboard's word RECOMPOSITION arrives
              // as a replace (`~~gon` -> `go`) that swallows hidden
              // markers, so remap it to visible text only. Only for typed
              // / composition input; toolbar toggles, undo, paste keep
              // their deliberate marker edits. Exception: a single
              // newline-shaped change (Enter comes via the keymap command
              // path as userEvent 'input') flows on to the run-split
              // guard below.
              const newlineShaped = ranges === 1 && collected[0].inserted === '\n';
              if (!newlineShaped && !tr.isUserEvent('input.type')) return tr;
              imeReplace = collected;
            }
          }
          // Cover every changed line, not just the caret's: a composition
          // replace can straddle.
          const head0 = tr.startState.selection.main.head;
          const spanFrom = imeReplace
            ? Math.min(head0, ...imeReplace.map(c => c.fromA)) : head0;
          const spanTo = imeReplace
            ? Math.max(head0, ...imeReplace.map(c => c.toA)) : head0;
          const line = tr.startState.doc.lineAt(spanFrom);
          const lineEnd = tr.startState.doc.lineAt(spanTo);
          const fake = {
            state: tr.startState,
            visibleRanges: [{ from: line.from, to: lineEnd.to }],
          } as never;
          const atomic = atomicRangesOf(buildDecorations(fake, 'preview'));
          // Enter arrives via the keymap command path (userEvent 'input'),
          // not as IME text: run the split guard for any single
          // newline-shaped change, whatever its label.
          {
            const nl: Array<{ fromA: number; toA: number; inserted: string }> = [];
            let nlOnly = true;
            tr.changes.iterChanges((fromA, toA, _fb, _tb, inserted) => {
              nl.push({ fromA, toA, inserted: inserted.toString() });
              if (inserted.toString() !== '\n') nlOnly = false;
            });
            if (nlOnly && nl.length === 1) {
              const split = newlineSplitGuardSpec(tr.startState, nl, atomic);
              if (split) return split;
            }
          }
          if (imeReplace) {
            // Armed pending exit: a typed insert at or inside the exited
            // run's closer belongs past it.
            const exitAt = tr.startState.field(pendingExitField, false) ?? null;
            if (exitAt !== null && imeReplace.length === 1) {
              const c0 = imeReplace[0];
              if (c0.fromA === c0.toA && c0.inserted && !c0.inserted.includes('\n')
                  && c0.fromA <= exitAt && exitAt - c0.fromA <= 4
                  && onlyHiddenBetween(atomic, c0.fromA, exitAt)) {
                return {
                  changes: { from: exitAt, to: exitAt, insert: c0.inserted },
                  selection: { anchor: exitAt + c0.inserted.length },
                  userEvent: 'input.type',
                };
              }
            }
            const flip = bulletFlipGuardSpec(tr.startState, atomic, imeReplace);
            if (flip) return flip;
            const displaced = misplacedInsertSpec(
              tr.startState, atomic, imeReplace, tr.startState.field(typedMarkerField, false) ?? null);
            if (displaced) return displaced;
            const remapped = imeVisibleRemapSpec(tr.startState, atomic, imeReplace);
            return remapped ?? tr;
          }
          const spec = previewBackspaceSpec(tr.startState, atomic);
          if (spec) return spec;
          // The ladder has no opinion: only a plain visible-char delete is
          // expected here. A composition delete can still arrive with a
          // range that swallows markers (`g~~` in one press, classified
          // delete.backward.compose): clamp it to visible text.
          const collected2: Array<{ fromA: number; toA: number; inserted: string }> = [];
          tr.changes.iterChanges((fromA, toA, _fb, _tb, inserted) => {
            collected2.push({ fromA, toA, inserted: inserted.toString() });
          });
          const clamped = imeVisibleRemapSpec(tr.startState, atomic, collected2);
          return clamped ?? tr;
        }),
        // Caret-legality invariant: an edit can reparse the line (deleting
        // `h` from `*h****** *` leaves `* *`, which is suddenly a bullet
        // item) and strand the caret strictly inside a hidden range or a
        // widget the new parse created. CM's atomicRanges only guard cursor
        // motion, not transaction-set selections, and with a caret inside
        // hidden syntax the cursor disappears and typing goes somewhere
        // invisible. Snap to the nearest edge after every change.
        EditorState.transactionFilter.of((tr) => {
          if (!tr.docChanged) return tr;
          if (tr.startState.field(editorModeField) !== 'preview') return tr;
          const sel = tr.newSelection.main;
          if (!sel.empty) return tr;
          const snapped = caretSnapAnchor(tr.newDoc, sel.head);
          if (snapped === null) return tr;
          return [tr, { selection: { anchor: snapped }, sequential: true }];
        }),
        syntaxHighlighting(codeHighlightStyle),
        history(),
        closeBrackets(),
        codeFolding(),
        // Fold carets on headings and code fences only (lib/foldGutter).
        foldCaretGutter(),
        // Paste handler: a range of spreadsheet cells becomes a pipe table
        // (lib/tablePaste; not inside a code block); a URL pasted over a
        // selection wraps it in markdown link syntax.
        EditorView.domEventHandlers({
          paste(e, view) {
            const clip = e.clipboardData?.getData('text/plain') ?? '';
            const table = tableFromPaste(clip, e.clipboardData?.getData('text/html') ?? '');
            if (table && !blockScanOf(view.state.doc).codeBlockLines.has(view.state.doc.lineAt(view.state.selection.main.from).number)) {
              e.preventDefault();
              // Excel puts a picture of the range beside the text: the note
              // window would add it as an attachment too.
              e.stopPropagation();
              view.dispatch(insertTableSpec(view.state, table, { replace: true, caret: 'after' }));
              return true;
            }
            const trimmed = clip.trim();
            if (!trimmed) return false;
            if (!/^https?:\/\/\S+$/i.test(trimmed)) return false;
            const { from, to } = view.state.selection.main;
            if (from === to) return false; // no selection: paste as-is
            const selected = view.state.sliceDoc(from, to);
            e.preventDefault();
            view.dispatch({
              changes: { from, to, insert: `[${selected}](${trimmed})` },
              selection: { anchor: from + 1, head: from + 1 + selected.length },
            });
            return true;
          },
        }),
        // Auto-close code blocks: when user types ``` and presses Enter,
        // insert closing ``` and place cursor between them
        keymap.of([
          { key: 'Mod-Enter', run: toggleCheckbox },
          // Bold and italic: the modal's toolbar advertises "Bold (Ctrl+B)" and
          // "Italic (Ctrl+I)" in its tooltips, and these bindings provide them. They
          // run the same `wrapSelection` the buttons call, so the toggle semantics
          // (press-on/press-off, I composing over bold, the pending pair and its
          // exit) are one implementation, not two.
          //
          // Returning true is what stops the browser's own Ctrl+B/Ctrl+I,
          // which in a contenteditable would otherwise insert <b>/<i> tags
          // into CodeMirror's DOM behind its back.
          { key: 'Mod-b', run: () => { wrapSelection('**', '**'); return true; } },
          { key: 'Mod-i', run: () => { wrapSelection('*', '*'); return true; } },
          // The same indent the toolbar's Indent / Outdent buttons run (a phone
          // has no Tab key): a list item nests one level, see lib/listIndent.
          { key: 'Tab', run: (v) => tableTabNext(v) || runIndent(v, 1) },
          { key: 'Shift-Tab', run: (v) => tableTabPrev(v) || runIndent(v, -1) },
          {
            key: 'Enter',
            run(view) {
              const mode = view.state.field(editorModeField);
              const { head } = view.state.selection.main;
              const line = view.state.doc.lineAt(head);
              const offset = head - line.from;

              // Enter at a table row's end (lib/tableEditing): a new table's
              // delimiter row, an empty row, or the table's end.
              // At a drawn table's edge in Preview, Enter adds a line, not a row.
              const tableEnter = atDrawnTableEdge(view.state, mode, head) ? null : tableEnterSpec(view.state);
              if (tableEnter) {
                view.dispatch(tableEnter);
                return true;
              }

              // In Preview mode: prevent splitting hidden markdown prefixes.
              // If the cursor appears to be at the "start" of visible text but
              // is actually inside a hidden prefix, insert the newline before
              // the prefix instead of through the middle of it.
              //
              // Only when there is visible text to protect. On an empty item
              // (`- `, `- [ ] `, `> `) the prefix IS the whole line, so the
              // caret at its end is at end-of-line, not in front of hidden
              // content, so acting here would push a blank line above the
              // marker instead of letting the list end (see `nonTightLists:
              // false` below).
              if (mode === 'preview') {
                const prefixMatch = line.text.match(/^( {0,3}(?:#{1,6} |[-*+] (?:\[[ xX]\] )?|\d+\. |> ))/);
                const hasContent = prefixMatch && line.text.length > prefixMatch[1].length;
                if (prefixMatch && hasContent && offset > 0 && offset <= prefixMatch[1].length) {
                  // Cursor is inside the hidden prefix: insert newline before the line
                  view.dispatch({
                    changes: { from: line.from, insert: '\n' },
                    selection: { anchor: line.from },
                  });
                  return true;
                }
              }

              // Auto-close code blocks, but only from an opening fence.
              // Enter on the closing fence of a block must not open a
              // new one: a hand-closed block would grow a stray ```
              // below it, an empty block every time. A fence line opens
              // a block when an even number of fence lines precede it.
              const opensBlock = (() => {
                let open = false;
                for (let i = 1; i < line.number; i++) {
                  if (/^```/.test(view.state.doc.line(i).text)) open = !open;
                }
                return !open;
              })();
              if (/^```\S*$/.test(line.text) && head === line.to && opensBlock) {
                // Check if there's already a closing fence below
                let hasClose = false;
                for (let i = line.number + 1; i <= view.state.doc.lines; i++) {
                  const below = view.state.doc.line(i);
                  if (/^```\s*$/.test(below.text)) { hasClose = true; break; }
                  if (below.text.trim() !== '' && i > line.number + 1) break;
                }
                if (!hasClose) {
                  view.dispatch({
                    changes: { from: line.to, insert: '\n\n```' },
                    selection: { anchor: line.to + 1 },
                  });
                  return true;
                }
              }
              // Markdown list continuation: continue bullets / numbered /
              // task items on Enter, ending the list on an empty item.
              // Returns false (default newline) when not in a list.
              return continueMarkup(view);
            },
          },
          {
            // Arrow down at end of document when last line is a code fence:
            // add new line below so user can escape the code block
            key: 'ArrowDown',
            run(view) {
              const { head } = view.state.selection.main;
              const doc = view.state.doc;
              const line = doc.lineAt(head);
              const lastLine = doc.line(doc.lines);

              // Only act if the very last line of the document is a closing ```
              if (!/^```\s*$/.test(lastLine.text)) return false;

              // Trigger if cursor is on the closing fence or the line just above it
              if (line.number === lastLine.number ||
                  (line.number === lastLine.number - 1 && head === line.to)) {
                view.dispatch({
                  changes: { from: doc.length, insert: '\n' },
                  selection: { anchor: doc.length + 1 },
                });
                return true;
              }
              return false;
            },
          },
          {
            // In Preview mode: prevent Backspace from deleting into hidden prefix
            key: 'Backspace',
            run(view) {
              const mode = view.state.field(editorModeField);
              if (mode !== 'preview') return false;

              const { head } = view.state.selection.main;
              const line = view.state.doc.lineAt(head);
              const offset = head - line.from;
              const prefixMatch = line.text.match(/^(#{1,4} |[-*] (\[[ x]\] )?|\d+\. |> )/);

              if (prefixMatch && offset <= prefixMatch[1].length && offset > 0) {
                // The cursor is at the end of a hidden prefix, where the person thinks
                // they're at the start of the line: remove the whole prefix. Inside it, do
                // nothing.
                if (offset === prefixMatch[1].length) {
                  // At the boundary: remove the prefix entirely
                  view.dispatch({
                    changes: { from: line.from, to: line.from + prefixMatch[1].length, insert: '' },
                  });
                  return true;
                }
                return true; // Swallow backspace inside prefix
              }
              return false;
            },
          },
          // Markdown's own Backspace, re-added by hand because `addKeymap:
          // false` above leaves out the package's high-precedence keymap (which
          // also binds Enter). The preview-mode handler right above
          // returns false in the other two modes, so this runs next.
          { key: 'Backspace', run: deleteMarkupBackward },
          ...closeBracketsKeymap,
          ...foldKeymap,
          ...defaultKeymap,
          ...historyKeymap,
        ]),
        // Seeded with the note's effective mode. The field's own `create`
        // reads the global, which is right for a fresh editor with no note
        // but would flash the wrong mode for one opened on a pinned note.
        editorModeField.init(() => effectiveMode()),
        pendingExitField,
        // Whether the last change was a hand-typed `*`/`_`/`~`/backtick,
        // read by the misplaced-insert guard above so a typed `**` is not
        // mistaken for a toolbar-made pending pair.
        typedMarkerField,
        // Only Preview escapes, and only when the user asked it to. Reading
        // the settings store through a closure rather than baking the value
        // in means flipping the checkbox takes effect immediately, with no
        // editor reconfiguration.
        markdownEscaper(() =>
          effectiveMode() === 'preview'
          && !settingsStore.settings().interpretMarkdown),
        // A hand-typed closing fence swallows the auto-inserted one under it
        // (every mode; the Enter handler above auto-closes in every mode).
        EditorState.transactionFilter.of((tr) => closingFenceDedupSpec(tr) ?? tr),
        // Block-replace math widgets live in their own state field:
        // CodeMirror forbids block decorations from plugin facets.
        // Which line hybrid mode shows raw: the caret's, while focused.
        revealLineExtension,
        // And a selection's lines, phones included: a line shown as text keeps
        // the text a selection's handles hold on to (asShownText).
        revealSelectedLinesFacet.of(true),
        // A drag from the start of a drawn line onto other lines takes in its
        // hidden marker (lib/lineStartDrag).
        lineStartDrag(s => s.field(editorModeField)),
        mathBlockDecorationsField,
        // The note's own images in its text: block widgets too.
        inlineImageExtension(s => s.field(editorModeField)),
        // Pipe tables drawn as tables, as on the cards (lib/tableField).
        tableExtension(s => s.field(editorModeField)),
        inlineImageOpen.of((id) => props.onOpenImage?.(id)),
        livePreviewPlugin,
        // A tap or click on a drawn link opens it outside the note, and does
        // not move the caret (lib/linkOpen).
        linkClicks,
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            const text = update.state.doc.toString();
            valueSync.emitted(text);
            // The live text put in as the editor is bound: news to the parent
            // only when it shows other words.
            if (text !== props.value || !update.transactions.some(tr => tr.annotation(boundToLiveText))) props.onChange(text);
          }
          if (props.onStylesChange && (update.selectionSet || update.docChanged)) {
            props.onStylesChange(activeEditorStyles(update.state));
          }
        }),
        EditorView.lineWrapping,
        // CodeMirror paints its own caret (.cm-cursor): the native caret
        // between two zero-width hidden-marker spans renders at nothing on
        // Android WebView, so the cursor seems to disappear when a marker is
        // typed. CM's cursor comes from coordsAtPos, which resolves marker
        // boundaries correctly. (Obsidian mobile ships this same setup.)
        drawSelection(),
        // CodeMirror marks its content autocapitalize="off" (and spellcheck
        // "false"), which tells a phone keyboard never to start a sentence or a
        // line with a capital, though a new line's first letter should be a
        // capital by default. With "sentences" the keyboard's shift is on at
        // the start of a note, of a line, of a numbered item and after . ? !,
        // and the person can still turn it off. Without it Samsung Keyboard
        // starts everything in lowercase. Not on a bullet, checkbox, quote or
        // heading line: there the keyboard reads the marker and CodeMirror's
        // cursor buffers (<img class="cm-widgetBuffer">) before the caret, not
        // a line start. It marks the content autocorrect="off" too. Keyboards
        // that honor it (Pingolin Keyboard since 0.2.3, AOSP-based ones, iOS)
        // then never correct a word in a note, and on Android and Mac
        // CodeMirror turns a double-space period back into a space. Notes get
        // autocorrect.
        EditorView.contentAttributes.of({ spellcheck: 'true', autocapitalize: 'sentences', autocorrect: 'on' }),
        EditorView.theme({
          '&': { flex: '1', fontSize: '16px', fontFamily: 'inherit' },
          '.cm-content': { padding: '8px 0', minHeight: '120px', caretColor: 'var(--accent-color)' },
          '.cm-cursor': { borderLeftColor: 'var(--accent-color)' },
          '.cm-line': { padding: '1px 0' },
          '.cm-focused': { outline: 'none' },
          '.cm-scroller': { overflow: 'auto' },
        }),
        selectionTheme,
        EditorState.tabSize.of(2),
        // Collaborative binding: empty initially. If a Y.Text is
        // provided, we lazy-load y-codemirror.next below and swap in
        // its extension via the compartment, so the ~150 kB Yjs +
        // y-protocols + y-codemirror payload only loads inside
        // NoteModal's collab session.
        collabCompartment.of([]),
        accessCompartment.of(access(!!props.readOnly)),
      ],
    });

    view = new EditorView({ state, parent: containerRef });
    // The note's images in its text: what the note window holds of them.
    view.dispatch({ effects: setInlineImageSources.of(props.inlineImages ?? {}) });
    // The listener above reports changes, and a new editor has had none. Its
    // toolbar would go on showing the last editor's state, as the composer's
    // does after a Discard, and a note opening on a heading would show none.
    props.onStylesChange?.(activeEditorStyles(view.state));

    // Effect, not a one-shot: the collab session opens after first render
    // (NoteModal assigns it in a post-render effect), so props.yText is
    // null when the view mounts and arrives later: a mount-time `if` would
    // bind the editor to nothing forever, so local edits would never enter
    // the Yjs doc even while presence works. Re-runs on every yText change
    // (session joined, rotation reopen) and swaps the compartment
    // accordingly.
    let boundYText: import('yjs').Text | null = null;
    /** Whether the compartment holds a binding. */
    let bindingInView = false;
    createEffect(() => {
      const yText = props.yText ?? null;
      const awareness = props.awareness ?? null;
      if (yText === boundYText) return;
      boundYText = yText;
      // A binding comes out before another goes in: swapped in place, its
      // plugin (the same one for every binding) would stay on the old text.
      if (bindingInView) {
        view?.dispatch({ effects: collabCompartment.reconfigure([]) });
        bindingInView = false;
      }
      if (!yText) return;
      const bind = (yCollab: YCollab) => {
        // Re-check: unmounted, or rebound again while the chunk loaded.
        if (!view || boundYText !== yText) return;
        // The editor takes the live text in the transaction that binds it:
        // the binding carries changes from then on, never a difference the
        // two held before, which it would send to everyone as an edit (the
        // plugin made by this transaction does not see it). No undo step.
        const change = smallestChange(view.state.doc.toString(), yText.toString());
        view.dispatch({
          ...(change ? { changes: change } : {}),
          effects: collabCompartment.reconfigure(yCollab(yText, awareness)),
          annotations: [Transaction.addToHistory.of(false), boundToLiveText.of(true)],
        });
        bindingInView = true;
      };
      // Loaded already (the note window loads it while its session joins):
      // bound in this task, with nothing typed or sent falling in between.
      const loaded = collabBindingNow();
      if (loaded) bind(loaded);
      else void loadCollabBinding().then(bind, () => {});
    });

    // Expose handle for toolbar interaction
    if (props.onReady) {
      props.onReady({
        // The same function `Mod-b` / `Mod-i` run, hoisted above onMount so
        // the button and the shortcut cannot diverge.
        wrapSelection,
        toggleLinePrefix(kind: LinePrefixKind) {
          if (!view) return;
          settleComposition();
          applyLineEdit(view, lineText => toggleLinePrefix(lineText, kind));
        },
        indent(dir: 1 | -1) {
          if (!view) return;
          settleComposition();
          runIndent(view, dir);
        },
        focus() {
          view?.focus();
        },
        toggleCodeBlock() {
          if (!view) return;
          settleComposition();
          const { from, to } = view.state.selection.main;
          const selected = view.state.sliceDoc(from, to);
          const firstLine = view.state.doc.lineAt(from).number;
          const lastLine = view.state.doc.lineAt(to).number;
          const scan = blockScanOf(view.state.doc);
          const block = scan.codeBlockRanges.find(
            range => firstLine <= range.end && lastLine >= range.start,
          );
          if (block) {
            const open = view.state.doc.line(block.start);
            const close = view.state.doc.line(block.end);
            const body = view.state.doc.sliceString(open.to, close.from);
            if (from === to && body.trim() === '') {
              const removeTo = close.to < view.state.doc.length ? close.to + 1 : close.to;
              view.dispatch({
                changes: { from: open.from, to: removeTo, insert: '' },
                selection: { anchor: open.from },
                userEvent: 'input.format',
              });
            }
            view.focus();
            return;
          }
          // A fence with no closing line runs to the end of the note, and a new
          // fence here would close it and open another under everything below.
          if (scan.codeBlockLines.has(firstLine) || scan.codeBlockLines.has(lastLine)) {
            view.focus();
            return;
          }
          view.dispatch({
            changes: { from, to, insert: '```\n' + selected + '\n```' },
            selection: { anchor: from + 4 },
            userEvent: 'input.format',
          });
          view.focus();
        },
        /**
         * Six levels from one button. A plain `insertLinePrefix('# ')` makes
         * only an H1 and stacks a second `# ` on the next press, leaving H2-H6
         * with no route through the UI: you would have to know the markdown,
         * which is exactly what the button exists to avoid.
         */
        cycleHeading() {
          if (!view) return;
          settleComposition();
          applyLineEdit(view, cycleHeadingEdit);
        },
        /**
         * A thematic break has to be alone on its line, so this never
         * decorates the caret's line: it opens a new one below and leaves the
         * caret past the rule, ready to keep typing.
         */
        insertImage(id: string, name: string) {
          if (!view) return;
          settleComposition();
          const ref = inlineImageRef(id, name);
          const { head } = view.state.selection.main;
          const line = view.state.doc.lineAt(head);
          const onBlankLine = line.text.trim() === '';
          const insert = onBlankLine ? `${ref}\n` : `\n${ref}\n`;
          const at = onBlankLine ? line.from : line.to;
          view.dispatch({
            changes: { from: at, to: onBlankLine ? line.to : at, insert },
            selection: { anchor: at + insert.length },
          });
          view.focus();
        },
        removeImage(id: string) {
          if (!view) return;
          const doc = view.state.doc;
          const want = id.toLowerCase();
          // Each line with its break (the last one with the break before
          // it), merged where they touch: one change, nothing overlapping.
          const ranges: { from: number; to: number }[] = [];
          for (let i = 1; i <= doc.lines; i++) {
            const line = doc.line(i);
            const m = INLINE_IMAGE_LINE.exec(line.text);
            if (!m || m[2].toLowerCase() !== want) continue;
            const range = line.to < doc.length
              ? { from: line.from, to: line.to + 1 }
              : { from: Math.max(0, line.from - 1), to: line.to };
            const last = ranges[ranges.length - 1];
            if (last && range.from <= last.to) last.to = Math.max(last.to, range.to);
            else ranges.push(range);
          }
          if (ranges.length) view.dispatch({ changes: ranges });
        },
        insertTable() {
          if (!view) return;
          settleComposition();
          view.dispatch(insertTableSpec(view.state, EMPTY_TABLE, { replace: false, caret: 'header' }));
          view.focus();
        },
        insertDivider() {
          if (!view) return;
          const { head } = view.state.selection.main;
          const line = view.state.doc.lineAt(head);
          const onBlankLine = line.text.trim() === '';
          const insert = onBlankLine ? '---\n' : '\n---\n';
          const at = onBlankLine ? line.from : line.to;
          view.dispatch({
            changes: { from: at, to: onBlankLine ? line.to : at, insert },
            selection: { anchor: at + insert.length },
          });
          view.focus();
        },
        /**
         * Leaves the URL selected rather than parking the caret next to it, so
         * the next keystroke replaces the placeholder instead of appending to
         * it. With a selection the selected text becomes the label.
         */
        insertLink() {
          if (!view) return;
          settleComposition();
          const { from, to } = view.state.selection.main;
          const fromLine = view.state.doc.lineAt(from);
          const toLine = view.state.doc.lineAt(to);
          if (
            fromLine.number === toLine.number
            && touchesMarkdownLink(fromLine.text, from - fromLine.from, to - fromLine.from)
          ) {
            view.focus();
            return;
          }
          const selected = view.state.sliceDoc(from, to);
          // Written into the note: the word for a link in the language shown.
          const label = selected || t('editor.linkFallback');
          const url = 'https://';
          const text = `[${label}](${url})`;
          // Preview hides everything but the label, so selecting the URL
          // there means typing into invisible text; select the label
          // instead and leave the URL for the raw modes.
          const preview = view.state.field(editorModeField) === 'preview';
          const selFrom = preview ? from + 1 : from + label.length + 3;
          const selLen = preview ? label.length : url.length;
          view.dispatch({
            changes: { from, to, insert: text },
            selection: { anchor: selFrom, head: selFrom + selLen },
            userEvent: 'input.format',
          });
          view.focus();
        },
        undo() {
          if (!view) return;
          undo(view);
          view.focus();
        },
        redo() {
          if (!view) return;
          redo(view);
          view.focus();
        },
        setContent(text: string) {
          if (!view) return;
          view.dispatch({
            changes: { from: 0, to: view.state.doc.length, insert: text },
          });
        },
      });
    }
  });

  onCleanup(() => view?.destroy());

  // Dispatching into CodeMirror from a reactive effect can land while an
  // update is in progress: cm throws, the throw kills the Solid effect,
  // and every later change silently stops syncing (the mode label keeps
  // cycling while the editor stays frozen in its old mode). All
  // effect-driven dispatches go through a microtask with verify-and-retry.
  const safeDispatch = (spec: () => Parameters<EditorView['dispatch']>[0], verify: () => boolean, attempt = 0) => {
    if (!view || attempt > 4) return;
    try {
      if (!verify()) view.dispatch(spec());
    } catch {
      setTimeout(() => safeDispatch(spec, verify, attempt + 1), 0);
      return;
    }
    if (!verify()) setTimeout(() => safeDispatch(spec, verify, attempt + 1), 0);
  };

  // Sync external value changes (a note loading, Discard's reset), never the
  // parent's echo of an edit this editor just made: two edits in one task
  // turned those echoes into an endless microtask loop that froze the page
  // (lib/editorValueSync.ts).
  const valueSync = createValueSync({
    doc: () => (view ? view.state.doc.toString() : props.value),
    value: () => props.value,
    replace: (text) => safeDispatch(
      () => ({ changes: { from: 0, to: view!.state.doc.length, insert: text } }),
      () => !view || view.state.doc.toString() === text,
    ),
    defer: (fn) => queueMicrotask(fn),
  });
  createEffect(() => valueSync.changed(props.value));
  // Read only, or not: the share can change while the note is open.
  createEffect(on(() => !!props.readOnly, (readOnly) => safeDispatch(
    () => ({ effects: accessCompartment.reconfigure(access(readOnly)) }),
    () => !view || view.state.readOnly === readOnly,
  ), { defer: true }));
  // The images the text shows, as the note window gets them.
  createEffect(() => {
    const sources = props.inlineImages ?? {};
    view?.dispatch({ effects: setInlineImageSources.of(sources) });
  });

  // Sync editor mode setting
  createEffect(() => {
    const mode = effectiveMode();
    queueMicrotask(() => safeDispatch(
      () => ({ effects: editorModeEffect.of(mode) }),
      () => !view || view.state.field(editorModeField) === mode,
    ));
  });

  // The mode is mirrored onto the wrapper (never into CodeMirror's own DOM) so
  // stylesheets can react to it. Preview and Hybrid drop the monospace body
  // face there: a mode whose job is to look like the finished note should not
  // render it as source, and on a 390px phone monospace wraps every line at
  // ~30 characters.
  return (
    <div
      ref={containerRef}
      class="note-editor-cm"
      classList={{
        'mode-preview': effectiveMode() === 'preview',
        'mode-hybrid': effectiveMode() === 'hybrid',
        'mode-markdown': effectiveMode() === 'markdown',
      }}
    />
  );
};

export default NoteEditor;
