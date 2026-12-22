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

import { Component, Show, createSignal } from 'solid-js';
import { apiRequest } from '../lib/apiClient';
import { REPORT_COPY } from '../lib/reportCopy';
import { HelplineLine } from './HelplineLine';
import { t } from '../lib/i18n';
import { Marked } from '../lib/i18n/Marked';

interface Props {
  /** The reader's own share of the note or notebook: the row the report names (POST /shares/inbox/{id}/report). */
  shareId: string;
  /** Open on the form, as a dialog opened to report does; otherwise a button opens it. */
  startOpen?: boolean;
  /** The form was cancelled. A dialog closes then. */
  onCancel?: () => void;
}

/**
 * Article 16 DSA: notice and action, for anything shared with the
 * reader: a notebook's invitation (SharedNotebooks), a single
 * shared note (its card in Shared with me), and a note opened from
 * either (its Share panel). Article 16 attaches to being a hosting
 * service rather than to publishing, so it applies although notes
 * are shared only with named people: the person a note was shared
 * with is the only one who can encounter a note they did not
 * write. The reference the reader is given is what a copyright
 * notice quotes to name the item, since nobody here can read it.
 */
export const ShareReport: Component<Props> = (props) => {
  const [open, setOpen] = createSignal(props.startOpen ?? false);
  const [reason, setReason] = createSignal('');
  const [reportEmail, setReportEmail] = createSignal('');
  const [goodFaith, setGoodFaith] = createSignal(false);
  const [reportError, setReportError] = createSignal<string | null>(null);
  const [reference, setReference] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);

  // Article 16(2)(a) wants a substantiated explanation and 16(2)(d) the
  // good-faith statement. Both are gated here as well as on the server so the
  // reporter learns what is missing while they are still looking at the form.
  const canReport = () => reason().trim().length >= 20 && goodFaith() && !busy();

  const cancel = () => {
    setOpen(false);
    setReason('');
    setReportEmail('');
    setGoodFaith(false);
    setReportError(null);
    props.onCancel?.();
  };

  const submit = async () => {
    if (!canReport()) return;
    setBusy(true);
    setReportError(null);
    const res = await apiRequest<{ reference: string }>(
      `/api/v1/shares/inbox/${props.shareId}/report`,
      {
        method: 'POST',
        body: {
          reason: reason().trim(),
          reporter_email: reportEmail().trim() || null,
          good_faith: goodFaith(),
        },
      },
    );
    setBusy(false);
    if (res.success) {
      setReference(res.data.reference);
      setOpen(false);
    } else {
      setReportError(res.error || t('report.sendFailed'));
    }
  };

  return (
    <section class="share-report">
      <Show when={reference()}>
        {(ref) => (
          <div class="share-report-done" role="status">
            <p>
              <strong>{REPORT_COPY.received}</strong>{' '}
              <Marked words={REPORT_COPY.reference(ref())} tags={{ code: (s) => <code>{s}</code> }} />
            </p>
            <p>{REPORT_COPY.next}</p>
            <p>{REPORT_COPY.timeframe}</p>
            <p>
              <HelplineLine />
            </p>
          </div>
        )}
      </Show>

      <Show when={!reference() && !open()}>
        <button
          type="button"
          class="share-report-open"
          onClick={() => setOpen(true)}
        >
          {t('report.open')}
        </button>
      </Show>

      <Show when={!reference() && open()}>
        <form
          class="share-report-form"
          onSubmit={(e) => { e.preventDefault(); void submit(); }}
        >
          <label>
            <span>{t('report.whyLabel')}</span>
            <textarea
              rows="3"
              value={reason()}
              onInput={(e) => setReason(e.currentTarget.value)}
              placeholder={t('report.whyPlaceholder')}
              required
            />
          </label>

          {/* Article 16(2)(c) exempts reports concerning offences
              against a child from naming the reporter. We know who
              you are because you are signed in, but the address is
              how we write back, and somebody in that position must
              be able to withhold it without withholding the
              report. */}
          <p class="share-report-note">
            {t('report.emailNote')}
          </p>

          <label>
            <span>{t('report.emailLabel')}</span>
            <input
              type="email"
              value={reportEmail()}
              onInput={(e) => setReportEmail(e.currentTarget.value)}
              autocomplete="email"
            />
          </label>

          <label class="share-report-check">
            <input
              type="checkbox"
              checked={goodFaith()}
              onChange={(e) => setGoodFaith(e.currentTarget.checked)}
            />
            <span>
              {t('report.goodFaith')}
            </span>
          </label>

          <Show when={reportError()}>
            <p class="share-report-error" role="alert">{reportError()}</p>
          </Show>

          <div class="share-report-actions">
            <button type="button" onClick={cancel} disabled={busy()}>
              {t('common.cancel')}
            </button>
            <button type="submit" disabled={!canReport()}>
              {busy() ? t('report.sending') : t('report.send')}
            </button>
          </div>
        </form>
      </Show>
    </section>
  );
};
