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
 * The page's side of the app shell's file channel, `window.pingolinSave`: a
 * request goes out with `postMessage`, and the shell answers it on the
 * object's `onmessage` (Android's reply proxy; on iOS the shim hands the reply
 * handler's answer there). Answers are matched to requests by id, step, part
 * and file, so two conversations can be under way at once.
 *
 * lib/shellSave.ts sends files out on it (a save in parts), and
 * lib/shellShared.ts reads in files shared into the app.
 */

export type ShellHook = {
  postMessage(message: string): void;
  onmessage?: ((event: { data: unknown }) => void) | null;
};

export interface ShellAnswer {
  id?: unknown;
  op?: unknown;
  index?: unknown;
  file?: unknown;
  ok?: unknown;
  [key: string]: unknown;
}

type ShellWindow = Window & { pingolinSave?: ShellHook };

/** The shell's object, or null in a browser (or an app without it). */
export function shellHook(): ShellHook | null {
  const hook = (window as ShellWindow).pingolinSave;
  return hook && typeof hook.postMessage === 'function' ? hook : null;
}

const waiting = new Map<string, (answer: ShellAnswer) => void>();
let listeningOn: ShellHook | null = null;

const keyOf = (m: { id?: unknown; op?: unknown; index?: unknown; file?: unknown }) =>
  JSON.stringify([m.id ?? null, m.op ?? null, m.index ?? null, m.file ?? null]);

function listen(hook: ShellHook) {
  if (listeningOn === hook) return;
  listeningOn = hook;
  hook.onmessage = (event) => {
    let answer: unknown;
    try {
      answer = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
    } catch {
      return;
    }
    if (!answer || typeof answer !== 'object') return;
    const key = keyOf(answer as ShellAnswer);
    const done = waiting.get(key);
    if (!done) return;
    waiting.delete(key);
    done(answer as ShellAnswer);
  };
}

/** Send a request and wait for its answer; null when none comes in `ms`. */
export function askShell(
  hook: ShellHook,
  message: { id: string; op: string; index?: number; file?: number; [key: string]: unknown },
  ms: number,
): Promise<ShellAnswer | null> {
  listen(hook);
  const key = keyOf(message);
  return new Promise((resolve) => {
    const finish = (answer: ShellAnswer | null) => {
      clearTimeout(timer);
      if (waiting.get(key) === finish) waiting.delete(key);
      resolve(answer);
    };
    const timer = setTimeout(() => finish(null), ms);
    waiting.set(key, finish);
    hook.postMessage(encode(message));
  });
}

/** Send a request no one waits for (dropping a save, closing a share). */
export function tellShell(hook: ShellHook, message: { id: string; op: string }): void {
  hook.postMessage(encode(message));
}

/**
 * Every request's JSON starts with its step, `{"op":…`: the iOS shim sends
 * exactly those to its reply handler (anything else is a one-message save),
 * and Android's channel tells a part by that start.
 */
function encode(message: { op: string }): string {
  const { op, ...rest } = message;
  return JSON.stringify({ op, ...rest });
}
