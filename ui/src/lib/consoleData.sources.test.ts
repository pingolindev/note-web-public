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
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';

/**
 * No console line prints decrypted or personal data. This goes by names: an argument, or a part of a template, that is
 * called like a person, an address, a note's words or a text is refused, and so is an error object, whose message can
 * quote decrypted text (lib/errorLine says what may be shown of one). Ids, counts, versions and statuses are fine.
 */
const UI = join(__dirname, '..', '..');

/** Fields that hold such data, printed as `x.field`. */
const FIELD = /^(?:name|displayName|display_name|email|recipient_email|owner_email|sender_email|address|text|body|content|message|notes?|title|labels?|checklistItems|items|boardState|payload|plaintext|data)$/;
/** Whole values that hold it, printed as they are. */
const VALUE = /^(?:e|err|error|reason|lastError|event|data|parsed|decrypted|plain|plaintext|json|text|name|email|address|message|notes?|content|title|body|labels?|recipient|recipients|sender|entry|draft|board|card|cards|term|query|row|rows|item|items|response|result|results|payload|url)$/;
const ERROR = /^(?:e|err|error|e\.error)$/;

/** What of `node` ends up in the console: the branches of a condition, the parts of a template or a sum. */
function printed(node: ts.Expression): ts.Expression[] {
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node)) return printed(node.expression);
  if (ts.isTemplateExpression(node)) return node.templateSpans.flatMap((s) => printed(s.expression));
  if (ts.isConditionalExpression(node)) return [...printed(node.whenTrue), ...printed(node.whenFalse)];
  if (ts.isBinaryExpression(node)) return [...printed(node.left), ...printed(node.right)];
  if (ts.isCallExpression(node) && node.expression.getText() === 'JSON.stringify') return node.arguments.flatMap(printed);
  return [node];
}

function refused(node: ts.Expression): boolean {
  if (ts.isIdentifier(node)) return VALUE.test(node.text);
  if (ts.isPropertyAccessExpression(node)) {
    return FIELD.test(node.name.text) && !(node.name.text === 'name' && ERROR.test(node.expression.getText()));
  }
  return ts.isObjectLiteralExpression(node) || ts.isSpreadElement(node);
}

function consoleFindings(file: string, text: string): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: string[] = [];
  const at = (node: ts.Node) => `${file}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
  const visit = (node: ts.Node) => {
    if (ts.isPropertyAccessExpression(node) && node.expression.getText() === 'console') {
      const call = node.parent;
      if (!ts.isCallExpression(call) || call.expression !== node) found.push(`${at(node)} ${node.getText()} handed on as a function`);
      else for (const part of call.arguments.flatMap(printed)) if (refused(part)) found.push(`${at(call)} ${part.getText()}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? files(join(dir, e.name)) : /\.(?:tsx?|js)$/.test(e.name) && !/\.(?:test|fixture)\./.test(e.name) ? [join(dir, e.name)] : []);

describe('what the console is given', () => {
  it('no line in the app or the service worker prints personal data or an error object', () => {
    const all = [...files(join(UI, 'src')), ...files(join(UI, 'public'))];
    expect(all.length).toBeGreaterThan(150);
    expect(all.flatMap((f) => consoleFindings(relative(UI, f), readFileSync(f, 'utf8')))).toEqual([]);
  });

  it('the check sees an address, a note\'s words, an error and a parser\'s answer, wherever they stand in the line', () => {
    for (const line of [
      'console.warn(`refused for ${recipient.email}`)', "console.warn('Skipping', note.id, note.title)", "console.warn('invalid', entry)",
      "console.error('failed:', err)", "console.log('x' + (ok ? s.owner_email : ''))", "console.info('x', JSON.stringify(data))",
      "console.warn('x', { itemId })", 'copy().catch(console.error)', 'console.error(`x: ${(e as Error).message}`)',
    ]) expect(consoleFindings('x.ts', line), line).toHaveLength(1);
  });

  it('and lets ids, counts and errorLine through', () => {
    for (const line of [
      'console.log(`note ${noteId}: ${rows.length} rows, v${version}`)', "console.error('failed:', errorLine(err))",
      "console.warn('x', note.id, response.status)", "console.warn('x', e instanceof Error ? e.name : 'error')",
    ]) expect(consoleFindings('x.ts', line), line).toEqual([]);
  });
});
