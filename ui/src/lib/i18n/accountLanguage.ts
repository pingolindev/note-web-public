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

import type { ApiResponse } from '../apiClient';
import { followAccountLanguage, shellDecidesLanguage } from './index';

type Request = <T>(url: string) => Promise<ApiResponse<T>>;

/**
 * Read the account's language from auth (the language the account site's
 * Settings writes, and whether it was chosen: `language_chosen`), once the
 * session is known, inside the apps as well as in a browser.
 *
 * Inside the apps the app's language decides what the page shows, so the
 * answer is not followed there; the read still goes out, because it carries
 * Pingolin-Language (lib/account.ts), and it is one of the two places auth
 * records the language a person's apps show, for the mail it sends.
 * Auth writes only when that language changes. An answer
 * that does not come leaves the page as it is.
 */
export async function readAccountLanguage(request: Request): Promise<void> {
  const r = await request<{ language?: unknown; language_chosen?: unknown }>('/api/v1/auth/preferences');
  if (r.success && !shellDecidesLanguage()) followAccountLanguage(r.data);
}
