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
 * Reads the app's source for two things the tests hold it to (never part of
 * the app's bundle: nothing the app runs imports it):
 *
 * - words written into the code instead of the locale files
 *   (hardcodedStrings.test.ts), and
 * - every `t('key')` call, so each key can be checked against en.json and
 *   each en.json key against its callers (translationKeys.test.ts).
 *
 * It parses with TypeScript rather than matching text, so a comment
 * describing a call is not a call, and JSX text, attributes and object
 * properties are told apart.
 *
 * Runs on its own too, for the files you are working on:
 *
 *     node scripts/i18n-scan.ts src/components/NoteCard.tsx
 */

import ts from 'typescript';

export interface Finding {
  /** Path as given (the tests give it relative to src/). */
  file: string;
  line: number;
  kind: 'jsx-text' | 'attribute' | 'jsx-expression' | 'property' | 'prose' | 'dynamic-key' | 'top-level-t';
  text: string;
}

export interface KeyUse {
  file: string;
  line: number;
  key: string;
  /** The call passes `count`: a plural key (key_one / key_other) satisfies it. */
  counted: boolean;
}

/** JSX attributes whose value is read out or shown. */
const SHOWN_ATTRIBUTES = new Set([
  'title', 'alt', 'placeholder', 'label',
  'aria-label', 'aria-description', 'aria-valuetext', 'aria-roledescription', 'aria-placeholder',
]);

/** Prop and property names that carry words to a dialog, a button or a line on screen. */
const SHOWN_PROPERTIES = new Set([
  'title', 'message', 'detail', 'body', 'label', 'confirmLabel', 'cancelLabel', 'text', 'description',
  'hint', 'placeholder', 'ariaLabel', 'heading', 'subtitle', 'caption', 'emptyText', 'tooltip', 'summary',
  'words', 'question', 'lead', 'note', 'action', 'actionLabel', 'buttonLabel', 'okLabel',
]);

const LETTER = /\p{L}/u;

/**
 * Words a person reads: a capitalised word to start, a sentence's end, or
 * plain words with spaces between them ("{n} notes selected"). Not a class
 * list with a dash ("sidebar-item active"), a key, an id, an all-caps token
 * (GET, SHA-256) or a CamelCase name (AbortError).
 */
export function looksLikeWords(value: string): boolean {
  const text = value.trim();
  if (!LETTER.test(text)) return false;
  if (/^[\p{Lu}\d_-]+$/u.test(text)) return false;
  if (/^\p{Lu}[\p{Ll}\d]*\p{Lu}[\p{L}\d]*$/u.test(text)) return false;
  // An HTTP header's name (Content-Type, Pingolin-Language).
  if (/^\p{Lu}[\p{L}\d]*(-\p{Lu}[\p{L}\d]*)+$/u.test(text)) return false;
  if (/^\p{Lu}\p{Ll}/u.test(text)) return true;
  if (/[.!?…:]$/.test(text) && /\p{L}\s+\p{L}/u.test(text)) return true;
  // Plain words: letters (and apostrophes, digits, commas) with spaces between, one of three letters or more.
  return /^[\p{L}\d'’,]+(\s+[\p{L}\d'’,]+)+[.!?…]?$/u.test(text) && /\p{L}{3}/u.test(text);
}

/** Calls whose string arguments are code, never shown. */
function isCodeCall(call: ts.CallExpression | ts.NewExpression, sf: ts.SourceFile): boolean {
  const callee = call.expression.getText(sf);
  if (/^console\./.test(callee)) return true;
  if (ts.isNewExpression(call) && /(^|\.)\w*Error$/.test(callee)) return true;
  return /(^|\.)(addEventListener|removeEventListener|dispatchEvent|getItem|setItem|removeItem|querySelector|querySelectorAll|getElementById|createElement|setAttribute|getAttribute|removeAttribute|hasAttribute|closest|matches|postMessage|importKey|deriveKey|deriveBits|encrypt|decrypt|digest|sign|verify|generateKey|exportKey|open|createObjectStore|transaction|objectStore|index|get|has|delete|set|add|toggle|contains|replace|startsWith|endsWith|includes|split|join|indexOf|lastIndexOf|match|matchAll|test|exec|padStart|padEnd|localeCompare|fetch|apiRequest|accountFetch|request|require|import|debug|warn|log)$/.test(callee);
}

/** The binding names under which this file imported `t` from the i18n module. */
function importedT(sf: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  for (const stmt of sf.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
    if (!/(^|\/)i18n(\/index)?$/.test(stmt.moduleSpecifier.text)) continue;
    const bindings = stmt.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) {
      for (const el of bindings.elements) {
        if ((el.propertyName ?? el.name).text === 't') names.add(el.name.text);
      }
    }
  }
  return names;
}

function isFunctionLike(node: ts.Node): boolean {
  return ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node)
    || ts.isMethodDeclaration(node) || ts.isGetAccessorDeclaration(node) || ts.isSetAccessorDeclaration(node)
    || ts.isConstructorDeclaration(node) || ts.isClassStaticBlockDeclaration(node);
}

/** A literal that is only ever compared, switched on, typed, imported or used as a key. */
function isStructural(node: ts.Node): boolean {
  const p = node.parent;
  if (!p) return true;
  if (ts.isImportDeclaration(p) || ts.isExportDeclaration(p) || ts.isExternalModuleReference(p) || ts.isImportTypeNode(p)) return true;
  if (ts.isLiteralTypeNode(p)) return true;
  if (ts.isCaseClause(p)) return true;
  if (ts.isElementAccessExpression(p) && p.argumentExpression === node) return true;
  if ((ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p) || ts.isPropertySignature(p) || ts.isEnumMember(p)) && p.name === node) return true;
  if (ts.isBinaryExpression(p)) {
    const op = p.operatorToken.kind;
    if (op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsEqualsToken
      || op === ts.SyntaxKind.EqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsToken
      || op === ts.SyntaxKind.InKeyword || op === ts.SyntaxKind.InstanceOfKeyword) return true;
  }
  if (ts.isExpressionStatement(p)) return true; // 'use strict'
  return false;
}

/** Whether a node sits inside a call whose arguments are code (console.*, new Error, addEventListener…). */
function insideCodeCall(node: ts.Node, sf: ts.SourceFile): boolean {
  for (let p = node.parent; p; p = p.parent) {
    if ((ts.isCallExpression(p) || ts.isNewExpression(p)) && p.arguments?.some((a) => a.pos <= node.pos && node.end <= a.end)) {
      if (isCodeCall(p, sf)) return true;
    }
    if (isFunctionLike(p) || ts.isSourceFile(p)) return false;
  }
  return false;
}

/** Inside the value of a JSX attribute that is never shown (class, style, href, data-*), without crossing a function. */
function insideHiddenAttribute(node: ts.Node, sf: ts.SourceFile): boolean {
  for (let p = node.parent; p; p = p.parent) {
    if (ts.isJsxAttribute(p)) {
      const name = p.name.getText(sf);
      return !SHOWN_ATTRIBUTES.has(name) && !SHOWN_PROPERTIES.has(name);
    }
    if (isFunctionLike(p) || ts.isSourceFile(p)) return false;
  }
  return false;
}

/** An assignment to a class name or a style: code. */
function assignedToClassOrStyle(node: ts.Node, sf: ts.SourceFile): boolean {
  const p = node.parent;
  return !!p && ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.EqualsToken && p.right === node
    && /\.(className|cssText|id|name|type|rel|target|href|src)$|\.style\.\w+$/.test(p.left.getText(sf));
}

/** The text of a string or template literal, with `{}` for each hole. */
function literalText(node: ts.Node): string | null {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isTemplateExpression(node)) return [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join('{}');
  return null;
}

/** Whether a literal is a value that reaches a JSX child or a shown attribute (through ?:, &&, ||, ??, parentheses). */
function shownThroughJsx(node: ts.Node): 'child' | 'attribute' | null {
  let cur: ts.Node = node;
  for (let p = node.parent; p; cur = p, p = p.parent) {
    if (ts.isParenthesizedExpression(p) || ts.isAsExpression(p) || ts.isNonNullExpression(p)) continue;
    if (ts.isConditionalExpression(p) && (p.whenTrue === cur || p.whenFalse === cur)) continue;
    if (ts.isBinaryExpression(p) && p.right === cur && [
      ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken,
    ].includes(p.operatorToken.kind)) continue;
    if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.PlusToken) continue;
    if (ts.isJsxExpression(p)) {
      const holder = p.parent;
      if (holder && (ts.isJsxElement(holder) || ts.isJsxFragment(holder))) return 'child';
      if (holder && ts.isJsxAttribute(holder)) {
        const name = holder.name.getText();
        return SHOWN_ATTRIBUTES.has(name) || SHOWN_PROPERTIES.has(name) ? 'attribute' : null;
      }
      return null;
    }
    return null;
  }
  return null;
}

export function scanSource(file: string, text: string): { findings: Finding[]; keys: KeyUse[] } {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const findings: Finding[] = [];
  const keys: KeyUse[] = [];
  const tNames = importedT(sf);
  const lineOf = (node: ts.Node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  const add = (kind: Finding['kind'], node: ts.Node, value: string) =>
    findings.push({ file, line: lineOf(node), kind, text: value.replace(/\s+/g, ' ').trim() });

  const visit = (node: ts.Node): void => {
    // t('key', …): the key is checked, its literal is not words.
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && tNames.has(node.expression.text)) {
      const [first, second] = node.arguments;
      if (first && (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first))) {
        const counted = !!second && ts.isObjectLiteralExpression(second)
          && second.properties.some((p) => (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) && p.name.getText(sf) === 'count');
        keys.push({ file, line: lineOf(node), key: first.text, counted });
      } else {
        add('dynamic-key', node, node.getText(sf));
      }
      let p: ts.Node | undefined = node.parent;
      while (p && !isFunctionLike(p) && !ts.isSourceFile(p)) p = p.parent;
      if (!p || ts.isSourceFile(p)) add('top-level-t', node, node.getText(sf));
      if (second) visit(second);
      return;
    }

    if (ts.isJsxText(node)) {
      const value = node.getText(sf).trim();
      if (LETTER.test(value)) add('jsx-text', node, value);
      return;
    }

    if (ts.isJsxAttribute(node)) {
      const name = node.name.getText(sf);
      const init = node.initializer;
      if (init && ts.isStringLiteral(init)) {
        if ((SHOWN_ATTRIBUTES.has(name) || SHOWN_PROPERTIES.has(name)) && (looksLikeWords(init.text) || /^\p{Lu}$/u.test(init.text.trim()))) {
          add('attribute', init, `${name}="${init.text}"`);
        }
        return;
      }
    }

    const literal = literalText(node);
    if (literal !== null) {
      if (isStructural(node) || insideCodeCall(node, sf) || insideHiddenAttribute(node, sf) || assignedToClassOrStyle(node, sf)) {
        if (ts.isTemplateExpression(node)) node.templateSpans.forEach((s) => visit(s.expression));
        return;
      }
      const through = shownThroughJsx(node);
      if (through === 'child' && LETTER.test(literal)) {
        add('jsx-expression', node, literal);
        return;
      }
      if (through === 'attribute' && (looksLikeWords(literal.replace(/\{\}/g, ' ')))) {
        add('attribute', node, literal);
        return;
      }
      const p = node.parent;
      if (p && ts.isPropertyAssignment(p) && p.initializer === node) {
        const key = p.name.getText(sf).replace(/^['"]|['"]$/g, '');
        if (SHOWN_PROPERTIES.has(key) && looksLikeWords(literal.replace(/\{\}/g, ' '))) {
          add('property', node, `${key}: ${literal}`);
          return;
        }
      }
      if (looksLikeWords(literal.replace(/\{\}/g, ' x '))) add('prose', node, literal);
      // A template literal's holes may hold more literals; visit them.
      if (ts.isTemplateExpression(node)) node.templateSpans.forEach((s) => visit(s.expression));
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return { findings, keys };
}
