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
 * The note's own images, drawn in its text (lib/inlineImages): each reference
 * line becomes the image, except the line being edited in hybrid mode, which
 * shows its text so it can be changed (as a math block does). Raw markdown
 * mode draws none. Lines in a code block are text.
 *
 * The images come from the note window (`setInlineImageSources`): the
 * attachment store's decrypted copies, by attachment id. A tap on an image
 * opens it (the `inlineImageOpen` facet); its × takes it out of the text,
 * leaving the file in the note.
 */
import { EditorState, Facet, RangeSetBuilder, StateEffect, StateField, type Extension } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import type { EditorMode } from './editorModeOverrides';
import { INLINE_IMAGE_LINE } from './inlineImages';
import { blockScanOf, revealLineOf } from './markdownDecorations';
import { t } from './i18n';

export interface InlineImageSource {
  /** The decrypted image, once the note window holds it. */
  url?: string;
  /** What shows beside the name until then: "Loading...", "Not found". */
  state?: string;
}

export const setInlineImageSources = StateEffect.define<Record<string, InlineImageSource>>();

const sourcesField = StateField.define<Record<string, InlineImageSource>>({
  create: () => ({}),
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setInlineImageSources)) return e.value;
    return value;
  },
});

/** Called with an image's attachment id when it is tapped. */
export const inlineImageOpen = Facet.define<(id: string) => void, ((id: string) => void) | null>({
  combine: (values) => values[0] ?? null,
});

/** The reference lines to draw: line number, attachment id, name. */
export function inlineImageLines(state: EditorState, mode: EditorMode): { line: number; id: string; name: string }[] {
  if (mode === 'markdown') return [];
  const doc = state.doc;
  const revealed = mode === 'hybrid' ? revealLineOf(state) : null;
  const code = blockScanOf(doc).codeBlockLines;
  const out: { line: number; id: string; name: string }[] = [];
  for (let i = 1; i <= doc.lines; i++) {
    if (i === revealed || code.has(i)) continue;
    const m = INLINE_IMAGE_LINE.exec(doc.line(i).text);
    if (m) out.push({ line: i, id: m[2].toLowerCase(), name: m[1] });
  }
  return out;
}

class InlineImageWidget extends WidgetType {
  constructor(readonly id: string, readonly name: string, readonly src: InlineImageSource | undefined) {
    super();
  }

  eq(other: InlineImageWidget): boolean {
    return other.id === this.id && other.name === this.name
      && other.src?.url === this.src?.url && other.src?.state === this.src?.state;
  }

  get estimatedHeight(): number {
    return this.src?.url ? 240 : 44;
  }

  toDOM(view: EditorView): HTMLElement {
    const box = document.createElement('div');
    box.className = this.src?.url ? 'cm-inline-image' : 'cm-inline-image cm-inline-image-waiting';
    const open = () => view.state.facet(inlineImageOpen)?.(this.id);
    if (this.src?.url) {
      const img = document.createElement('img');
      img.src = this.src.url;
      img.alt = this.name;
      img.draggable = false;
      img.addEventListener('load', () => view.requestMeasure());
      box.appendChild(img);
    } else {
      const label = document.createElement('span');
      label.textContent = this.src?.state ? `${this.name} · ${this.src.state}` : this.name;
      box.appendChild(label);
    }
    box.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('.cm-inline-image-remove')) return;
      e.preventDefault();
      open();
    });
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'cm-inline-image-remove';
    remove.setAttribute('aria-label', t('editor.removeFromText'));
    remove.title = t('editor.removeFromText');
    remove.textContent = '×';
    remove.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      // A note this reader may only read (lib/noteAccess) keeps its images.
      if (view.state.readOnly) return;
      const pos = view.posAtDOM(box);
      const line = view.state.doc.lineAt(pos);
      const doc = view.state.doc;
      // The line and its break: the text closes up around it.
      const from = line.number > 1 && line.to === doc.length ? line.from - 1 : line.from;
      const to = line.to < doc.length ? line.to + 1 : line.to;
      view.dispatch({ changes: { from, to } });
    });
    box.appendChild(remove);
    return box;
  }

  /** Its own clicks are its own: the editor does not move the caret for them. */
  ignoreEvent(): boolean {
    return true;
  }
}

function build(state: EditorState, modeOf: (s: EditorState) => EditorMode): DecorationSet {
  const sources = state.field(sourcesField);
  const builder = new RangeSetBuilder<Decoration>();
  for (const { line, id, name } of inlineImageLines(state, modeOf(state))) {
    const at = state.doc.line(line);
    builder.add(at.from, at.to, Decoration.replace({
      widget: new InlineImageWidget(id, name, sources[id]),
      block: true,
    }));
  }
  return builder.finish();
}

/** The fields, reading the editor's mode through `modeOf`. */
export function inlineImageExtension(modeOf: (s: EditorState) => EditorMode): Extension {
  const decorations = StateField.define<DecorationSet>({
    create: (state) => build(state, modeOf),
    update(value, tr) {
      const sourcesChanged = tr.effects.some((e) => e.is(setInlineImageSources));
      if (tr.docChanged || sourcesChanged
        || revealLineOf(tr.startState) !== revealLineOf(tr.state)
        || modeOf(tr.startState) !== modeOf(tr.state)) {
        return build(tr.state, modeOf);
      }
      return value;
    },
    provide: (f) => EditorView.decorations.from(f),
  });
  return [sourcesField, decorations];
}
