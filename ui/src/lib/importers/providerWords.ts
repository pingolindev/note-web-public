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

import { t } from '../i18n';
import type { ProviderSpec } from './providerSpecs';

/** What the import page says about a provider. */
export interface ProviderWords {
  name: string;
  /** Markdown, rendered as the spec's own is. */
  instructions: string;
  caveats: string[];
}

/**
 * A provider's words in the language shown.
 *
 * The spec (provider-specs.json, written by the mobile SDK) carries them in
 * English. This page words the providers it knows from the locale files, and
 * providerWords.test.ts holds their English to the spec's: a change of words
 * in the SDK fails that test until the locale files follow. A provider the
 * page does not know yet keeps the spec's own words rather than showing
 * nothing.
 */
export function providerWords(spec: ProviderSpec): ProviderWords {
  switch (spec.id) {
    case 'google_keep':
      return {
        name: spec.display_name,
        instructions: t('importer.keepInstructions'),
        caveats: [t('importer.keepCaveatTrash'), t('importer.keepCaveatImages')],
      };
    case 'evernote_file':
      return {
        name: spec.display_name,
        instructions: t('importer.evernoteInstructions'),
        caveats: [t('importer.evernoteCaveatTags'), t('importer.evernoteCaveatMedia')],
      };
    case 'standard_notes_file':
      return {
        name: spec.display_name,
        instructions: t('importer.standardNotesInstructions'),
        caveats: [t('importer.standardNotesCaveatEncrypted')],
      };
    case 'plain_text':
      return { name: t('importer.plainTextName'), instructions: t('importer.plainTextInstructions'), caveats: [] };
    case 'trello_file':
      return {
        name: spec.display_name,
        instructions: t('importer.trelloInstructions'),
        caveats: [t('importer.trelloCaveatArchived'), t('importer.trelloCaveatFiles'), t('importer.trelloCaveatComments')],
      };
    default:
      return { name: spec.display_name, instructions: spec.instructions_markdown, caveats: spec.caveats };
  }
}
