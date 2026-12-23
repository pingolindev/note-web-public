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
import { byId, providerSpecs, sourceForSpec } from './providerSpecs';
import { fileParserFor } from './parserFactory';
import { providerWords } from './providerWords';

/**
 * Trello is one of the import page's providers: its own, beside the list the
 * SDK writes, which stays as it is.
 */
describe('Trello on the import page', () => {
  it('is listed among the files, before plain text, which stays last', () => {
    const ids = providerSpecs.filter(p => p.section === 'file').map(p => p.id);
    expect(ids).toContain('trello_file');
    expect(ids.indexOf('trello_file')).toBe(ids.indexOf('plain_text') - 1);
    expect(ids[ids.length - 1]).toBe('plain_text');
  });

  it('takes a .json file, as the other JSON providers do, so the phones\' pickers see nothing new', () => {
    const spec = byId('trello_file')!;
    expect(spec.auth_method).toEqual({ kind: 'file_upload', mime_types: ['application/json'] });
    expect(byId('standard_notes_file')!.auth_method).toEqual(spec.auth_method);
  });

  it('is read by the Trello parser', () => {
    const spec = byId('trello_file')!;
    expect(sourceForSpec(spec)).toBe('TRELLO');
    expect(fileParserFor('TRELLO')).not.toBeNull();
    expect(providerWords(spec).name).toBe('Trello');
  });

  it('leaves the shared list as the SDK writes it', () => {
    const shared = JSON.parse(readFileSync(join(__dirname, 'provider-specs.json'), 'utf8')) as { id: string }[];
    expect(shared.map(p => p.id)).not.toContain('trello_file');
  });
});
