import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * A card's corner row, laid out so the select circle never runs into a
 * board's column counts. From the right: the pin, the card's kind (a list, a
 * board), and the select circle to their left, never dropped below them onto
 * the card's content. Nothing in the card runs under the row. This reads the
 * rules in the stylesheet; how each kind of card looks at phone and desktop
 * widths needs a browser.
 */
const css = readFileSync(join(__dirname, '..', 'index.css'), 'utf8');

/** The declarations of the first rule whose selector list is exactly `selector`. */
function rule(selector: string): string | null {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  return css.match(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`))?.[1] ?? null;
}

describe('a card\'s corner row', () => {
  it('puts the select circle left of the corner icons, in their row', () => {
    const select = rule('.note-card-select');
    expect(select).toMatch(/right:\s*calc\(8px \+ var\(--corner, 0px\)\);/);
    expect(select).toMatch(/top:\s*1px;/);
    expect(rule('.note-card:has(.pin-badge),\n.note-card:has(.checklist-badge)')).toMatch(/--corner:\s*22px;/);
    expect(rule('.note-card:has(.checklist-badge-shifted)')).toMatch(/--corner:\s*44px;/);
  });

  it('never drops the circle below them, onto a list\'s first line or a board\'s column count', () => {
    expect(css).not.toMatch(/\.note-card:has\(\.pin-badge, \.checklist-badge\) \.note-card-select\s*\{[^}]*top:\s*34px/);
  });

  it('keeps the title\'s first line, or with no title the preview\'s, clear of the row', () => {
    const reserve = rule('.note-card-title::before,\n.note-card:not(:has(.note-card-title)) .note-card-preview::before');
    expect(reserve).toMatch(/float:\s*right;/);
    expect(reserve).toMatch(/width:\s*calc\(var\(--corner, 0px\) \+ 22px\);/);
    expect(reserve).toMatch(/height:\s*1lh;/);
  });

  it('starts a list or a board with no title below the row', () => {
    expect(rule('.note-card:not(:has(.note-card-title, .note-card-cover)) .note-card-board')).toMatch(/margin-top:\s*22px;/);
    expect(rule('.note-card:not(:has(.note-card-title, .note-card-cover)) .note-card-checklist')).toMatch(/margin-top:\s*18px;/);
  });
});
