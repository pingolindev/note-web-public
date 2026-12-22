import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { lockedNoticeShows, parseHidden } from './lockedNoticeHidden';
import { translate } from './i18n/translate';

/**
 * The notice about notes lost after a
 * password reset can be dismissed for good.
 */
describe('the locked-notes notice', () => {
  const locked = new Set(['a', 'b']);
  it('shows while notes are locked and nothing was dismissed', () => {
    expect(lockedNoticeShows(locked, new Set())).toBe(true);
    expect(lockedNoticeShows(new Set(), new Set())).toBe(false);
  });
  it('stays away once dismissed for those notes, also when some are restored', () => {
    expect(lockedNoticeShows(locked, new Set(['a', 'b']))).toBe(false);
    expect(lockedNoticeShows(new Set(['a']), new Set(['a', 'b']))).toBe(false);
  });
  it('comes back when a later reset locks other notes', () => {
    expect(lockedNoticeShows(new Set(['a', 'b', 'c']), new Set(['a', 'b']))).toBe(true);
  });
  it('reads unreadable storage as nothing dismissed', () => {
    expect(parseHidden(null).size).toBe(0);
    expect(parseHidden('not json').size).toBe(0);
    expect(parseHidden('{"a":1}').size).toBe(0);
    expect([...parseHidden('["a",3,"b"]')]).toEqual(['a', 'b']);
  });
  it('the notice has the button, and decides by the stored dismissal', () => {
    const src = readFileSync(join(new URL('..', import.meta.url).pathname, 'components', 'LockedNotesNotice.tsx'), 'utf8');
    expect(src).toMatch(/<button[^>]*onClick=\{dismiss\}>\{t\('locked\.dontShowAgain'\)\}<\/button>/);
    expect(translate('en', 'locked.dontShowAgain')).toBe("Don't show again");
    expect(src).toMatch(/<Show when=\{lockedNoticeShows\(notesStore\.lockedOwnIds\(\), hidden\(\)\)\}>/);
  });
});
