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

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { looksLikeWords, scanSource } from './scan';
import { scanApp } from './sources.testlib';

/**
 * No words in the code: every string a person reads or hears comes from the
 * locale files, in every language (Quebec's Charter of the French Language
 * asks for French on every screen). scan.ts reads JSX text, the attributes
 * that are shown or read out (title, aria-label, alt, placeholder…), the
 * props and properties that carry words to a dialog (message, detail,
 * confirmLabel…), and any other literal that reads as a sentence.
 *
 * What stays in the code must say why: untranslated.json, matched by file and
 * text, each with its reason. An entry that matches nothing fails too, so the
 * list cannot outlive its strings.
 */

interface Allowed { file: string; text: string; why: string }
const allowed = JSON.parse(readFileSync(join(__dirname, 'untranslated.json'), 'utf8')) as Allowed[];

const { findings } = scanApp();
const isAllowed = (f: { file: string; text: string }) => allowed.some((a) => a.file === f.file && f.text.includes(a.text));
const WORD_KINDS = new Set(['jsx-text', 'attribute', 'jsx-expression', 'property', 'prose']);

describe('no words in the code', () => {
  it('none outside the locale files, but those untranslated.json lists with a reason', () => {
    const left = findings
      .filter((f) => WORD_KINDS.has(f.kind) && !isAllowed(f))
      .map((f) => `${f.file}:${f.line}  ${f.kind}  ${f.text.slice(0, 120)}`);
    expect(left, 'move these into src/lib/i18n/locales (scripts/i18n-scan.ts lists them by file)').toEqual([]);
  });

  it('every exception in untranslated.json says why, and still matches a string', () => {
    expect(allowed.filter((a) => !a.why || a.why.trim().length < 10)).toEqual([]);
    const stale = allowed.filter((a) => !findings.some((f) => f.file === a.file && f.text.includes(a.text)));
    expect(stale, 'no longer in the code: take them off the list').toEqual([]);
  });

  it('the scan sees the shapes it forbids', () => {
    const tsx = (code: string) => scanSource('x.tsx', code).findings.map((f) => `${f.kind}: ${f.text}`);
    expect(tsx('const A = () => <p>Your notes</p>;')).toEqual(['jsx-text: Your notes']);
    expect(tsx('const A = () => <button aria-label="Close note" />;')).toEqual(['attribute: aria-label="Close note"']);
    expect(tsx("const A = (p) => <span>{p.on ? 'Shared' : 'Private'}</span>;")).toEqual(['jsx-expression: Shared', 'jsx-expression: Private']);
    expect(tsx("const A = (p) => <span title={p.n ? 'Remove label' : undefined} />;")).toEqual(['attribute: Remove label']);
    expect(tsx("const a = () => confirmAction({ message: 'Delete this note?', confirmLabel: 'Delete' });")).toEqual([
      'property: message: Delete this note?', 'property: confirmLabel: Delete',
    ]);
    expect(tsx('const a = (n: number) => setLine(`${n} notes selected`);')).toEqual(['prose: {} notes selected']);
    expect(tsx("const a = () => <p>{t('notes.x') || 'Close'}</p>;")).toEqual(['jsx-expression: Close']);
  });

  it('and lets code through', () => {
    const tsx = (code: string) => scanSource('x.tsx', code).findings;
    expect(tsx(`import { t } from '../lib/i18n';
      const A = (p) => <div class={p.on ? 'sidebar-item active' : 'tab active'} data-testid="Close" role="dialog">{t('common.close')}</div>;
      const k = (e: KeyboardEvent) => e.key === 'Escape' || e.key === 'Enter';
      const m = () => fetch('/api/v1/notes', { method: 'POST', headers: { 'Content-Type': 'application/json' } });
      const l = () => console.warn('Metadata write still rejected after rebase');
      const e = () => { throw new Error('Crypto not ready'); };
      const s = { 'Some Key': 1 }; type T = 'Hybrid' | 'Preview';`)).toEqual([]);
    expect(looksLikeWords('SHA-256')).toBe(false);
    expect(looksLikeWords('AbortError')).toBe(false);
    expect(looksLikeWords('pingolin-device-changed')).toBe(false);
    expect(looksLikeWords('Content-Type')).toBe(false);
    expect(looksLikeWords('Pingolin-Language')).toBe(false);
    expect(looksLikeWords('Sign-in failed')).toBe(true);
    expect(looksLikeWords('Untitled')).toBe(true);
  });

  it('a t() call is a key, not words', () => {
    const r = scanSource('x.tsx', "import { t } from './lib/i18n';\nconst A = () => <p>{t('notes.empty', { count: 2 })}</p>;");
    expect(r.findings).toEqual([]);
    expect(r.keys).toEqual([{ file: 'x.tsx', line: 2, key: 'notes.empty', counted: true }]);
  });
});
