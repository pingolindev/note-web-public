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
 * The page gets shorter when a phone's keyboard comes up, in Chrome too.
 *
 * Chrome on Android lays its keyboard over the page unless the viewport tag
 * says `interactive-widget=resizes-content`, so a new note's Done would sit
 * under the keyboard there. With the key the page is resized as Note for
 * Android's WebView is (the app resizes that itself, and the key changes
 * nothing there). Measured in Chrome on an Android phone: the page stayed 770
 * px tall with the keyboard up; with the key added at run time it was 438.
 *
 * Added at run time, and only in a Chromium browser or app: WebKit (Safari,
 * Note for iPhone) does not know the key and logs an error for it in the
 * served tag, and keeps its own way of showing the keyboard either way.
 * Chromium alone has `navigator.virtualKeyboard`.
 */
export function askKeyboardToResizeContent(doc: Pick<Document, 'querySelector'> = document, nav: object = navigator): boolean {
  if (!('virtualKeyboard' in nav)) return false;
  const meta = doc.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  if (!meta || /interactive-widget/.test(meta.content)) return false;
  meta.content = `${meta.content}, interactive-widget=resizes-content`;
  return true;
}
