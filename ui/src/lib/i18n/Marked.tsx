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

import { For, type JSX } from 'solid-js';
import { splitMarked } from './markup';

/**
 * Words with marked parts (markup.ts), each part drawn by the renderer named
 * for its tag:
 *
 *     <Marked words={t('notes.sharedHint')} tags={{ b: (s) => <strong>{s}</strong> }} />
 *
 * A tag with no renderer is drawn as plain text, so a translation can never
 * put an element on the page that the code did not ask for.
 */
export function Marked(props: { words: string; tags: Record<string, (inner: string) => JSX.Element> }): JSX.Element {
  return (
    <For each={splitMarked(props.words)}>
      {(piece) => {
        const render = piece.tag ? props.tags[piece.tag] : undefined;
        return render ? render(piece.text) : piece.text;
      }}
    </For>
  );
}
