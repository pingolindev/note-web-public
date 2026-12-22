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

import { For, createMemo, type JSX } from 'solid-js';
import { language } from '../lib/i18n';
import { deviceRegion, helplineFor, helplinePieces } from '../lib/helpline';

/**
 * The child helpline for the device's region (lib/helpline.ts), in the language shown: plain text and
 * links, no logo. A number is a tel: or sms: link and never breaks over two lines; an address opens
 * outside the page.
 */
export function HelplineLine(): JSX.Element {
  const pieces = createMemo(() => helplinePieces(helplineFor(deviceRegion(), language())));
  return (
    <For each={pieces()}>
      {(piece) => {
        if (piece.href && piece.number) {
          return <a class="helpline-number" href={piece.href}>{piece.text}</a>;
        }
        if (piece.href) {
          return <a href={piece.href} target="_blank" rel="noopener noreferrer">{piece.text}</a>;
        }
        if (piece.number) return <span class="helpline-number">{piece.text}</span>;
        return piece.text;
      }}
    </For>
  );
}
