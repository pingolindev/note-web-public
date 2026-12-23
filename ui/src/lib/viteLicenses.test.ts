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
 * The build's "Open source licenses" page (vite-licenses.ts): which package a
 * module is in, what the page names for the real packages the editor ships,
 * and the cases that must fail the build instead of writing a short page.
 */
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { commonjsNotice, componentsOf, packageDirOf, pageFile, pageWords, PAGE_LANGUAGES, renderPage, type Component } from '../../vite-licenses';

const UI = resolve(__dirname, '../..');

describe('packageDirOf', () => {
  it('finds the package, scoped or not, nested or not, behind a query or a virtual prefix', () => {
    expect(packageDirOf('/a/ui/node_modules/solid-js/dist/solid.js')).toBe('/a/ui/node_modules/solid-js');
    expect(packageDirOf('/a/ui/node_modules/@codemirror/view/dist/index.js')).toBe('/a/ui/node_modules/@codemirror/view');
    expect(packageDirOf('\0/a/ui/node_modules/jszip/dist/jszip.min.js?commonjs-module')).toBe('/a/ui/node_modules/jszip');
    expect(packageDirOf('/a/ui/node_modules/x/node_modules/@s/y/i.js')).toBe('/a/ui/node_modules/x/node_modules/@s/y');
    expect(packageDirOf('C:\\a\\ui\\node_modules\\idb\\build\\index.js')).toBe('C:/a/ui/node_modules/idb');
  });

  it('answers null for the app and for Vite\'s own modules', () => {
    expect(packageDirOf('/a/ui/src/main.tsx')).toBeNull();
    expect(packageDirOf('\0vite/preload-helper.js')).toBeNull();
    expect(packageDirOf('/a/ui/node_modules/@scope')).toBeNull();
  });
});

/**
 * A node_modules laid out like the real one, so this runs where no install is
 * at hand (or where a checkout's node_modules is not the lockfile's). The
 * image build runs the plugin on the real packages and fails on any of the
 * cases below.
 */
function fixtureRoot(opts: { coreJs?: string } = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'licences-fixture-'));
  const put = (path: string, text: string) => {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  const pkg = (name: string, version: string, license: string, extra: Record<string, unknown> = {}) =>
    put(`node_modules/${name}/package.json`, JSON.stringify({ name, version, license, ...extra }));
  const mit = (who: string) => `MIT License\n\nCopyright (c) ${who}\n\nPermission is hereby granted, free of charge.`;

  pkg('solid-js', '1.9.12', 'MIT', { homepage: 'https://solidjs.com' });
  put('node_modules/solid-js/LICENSE', mit('Ryan Carniato'));
  pkg('katex', '0.19.1', 'MIT', { repository: 'KaTeX/KaTeX' });
  put('node_modules/katex/LICENSE', mit('Khan Academy'));

  pkg('pdfjs-dist', '6.5.438', 'Apache-2.0', { repository: { url: 'git+https://github.com/mozilla/pdf.js.git' } });
  put('node_modules/pdfjs-dist/LICENSE', 'Apache License 2.0');
  const coreJs = `copyright: '© Denis Pushkarev', license: 'https://github.com/zloirock/core-js/blob/v${opts.coreJs ?? '3.51.0'}/LICENSE'`;
  put('node_modules/pdfjs-dist/legacy/build/pdf.mjs', coreJs);
  put('node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs', coreJs);
  for (const f of ['cmaps/LICENSE', 'standard_fonts/LICENSE_FOXIT', 'standard_fonts/LICENSE_LIBERATION', 'wasm/LICENSE_PDFJS_OPENJPEG',
    'wasm/LICENSE_JBIG2', 'wasm/LICENSE_PDFJS_JBIG2', 'wasm/LICENSE_PDFJS_QCMS', 'iccs/LICENSE']) {
    put(`node_modules/pdfjs-dist/${f}`, `notice of ${f}`);
  }

  pkg('jszip', '3.10.1', '(MIT OR GPL-3.0-or-later)');
  put('node_modules/jszip/LICENSE.markdown', 'JSZip is dual licensed');
  put('node_modules/jszip/dist/jszip.min.js', '/*! JSZip v3.10.1 ... JSZip uses the library pako released under the MIT license */');
  pkg('pako', '1.0.11', '(MIT AND Zlib)');
  put('node_modules/pako/LICENSE', mit('Vitaly Puzrin and Andrei Tuputcyn'));

  pkg('vite', '7.3.7', 'MIT');
  put('node_modules/vite/LICENSE.md', [
    '# Vite core license', 'Vite is released under the MIT license:', '', mit('2019-present, VoidZero Inc. and Vite contributors'), '',
    '# Licenses of bundled dependencies', '---------------------------------------', '',
    '## @rollup/plugin-alias, @rollup/plugin-commonjs', 'License: MIT', '',
    '> The MIT License (MIT)', '> ', '> Copyright (c) 2019 RollupJS Plugin Contributors', '>', '> Permission is hereby granted, free of charge.',
    '', '---------------------------------------', '', '## other', '> Permission is hereby granted, to someone else.',
  ].join('\n'));

  put('licenses/core-js.LICENSE', 'Copyright (c) 2013–2025 Denis Pushkarev (zloirock.ru)\n\nPermission is hereby granted, free of charge.');
  return root;
}

const shippedIds = (root: string) => [
  join(root, 'node_modules/solid-js/dist/solid.js'),
  join(root, 'node_modules/pdfjs-dist/legacy/build/pdf.mjs'),
  `\0${join(root, 'node_modules/jszip/dist/jszip.min.js')}?commonjs-module`,
  join(root, 'node_modules/katex/dist/katex.min.css'),
  '\0vite/preload-helper.js',
  '\0commonjsHelpers.js',
];

describe('componentsOf', () => {
  let root = '';
  afterEach(() => { if (root) rmSync(root, { recursive: true, force: true }); root = ''; });
  const list = () => { root = fixtureRoot(); return componentsOf(shippedIds(root), root); };

  it('names each package with its version, licence, source and its own licence text', () => {
    const components = list();
    const solid = components.find((c) => c.name === 'solid-js')!;
    expect(solid).toMatchObject({ version: '1.9.12', licence: 'MIT', url: 'https://solidjs.com' });
    expect(solid.texts).toEqual([{ file: 'LICENSE', text: expect.stringContaining('Ryan Carniato') }]);
    expect(components.find((c) => c.name === 'katex')!.url).toBe('https://github.com/KaTeX/KaTeX');
    expect(components.find((c) => c.name === 'pdfjs-dist')!.url).toBe('https://github.com/mozilla/pdf.js');
    expect(components.find((c) => c.name === 'jszip')!.note).toBe('Offered under MIT or GPL-3.0-or-later; used under MIT.');
  });

  it('names what arrives inside other packages\' files: core-js in pdf.js, pako in jszip', () => {
    const components = list();
    const coreJs = components.find((c) => c.name === 'core-js')!;
    expect(coreJs).toMatchObject({ version: '3.51.0', licence: 'MIT' });
    expect(coreJs.texts[0].text).toMatch(/Denis Pushkarev/);
    expect(components.find((c) => c.name === 'pako')).toMatchObject({ licence: '(MIT AND Zlib)', version: '' });
  });

  it('names pdf.js\'s data files, which are copied after the build', () => {
    const data = list().filter((c) => c.name.startsWith('pdf.js '));
    expect(data.map((c) => c.name)).toEqual(expect.arrayContaining([
      'pdf.js character maps (Adobe)', 'pdf.js standard fonts: Liberation Sans', 'pdf.js OpenJPEG decoder',
    ]));
    expect(data.find((c) => c.name === 'pdf.js JBIG2 decoder (PDFium)')!.texts.map((t) => t.file)).toEqual(['LICENSE_JBIG2', 'LICENSE_PDFJS_JBIG2']);
  });

  it('names Vite for its helpers with its own notice only, and the CommonJS helpers\' authors', () => {
    const components = list();
    const vite = components.find((c) => c.name === 'vite')!;
    expect(vite.texts[0].text).toMatch(/VoidZero Inc\. and Vite contributors/);
    expect(vite.texts[0].text).not.toMatch(/bundled dependencies/);
    expect(components.find((c) => c.name === '@rollup/plugin-commonjs')!.texts[0].text).toMatch(/RollupJS Plugin Contributors/);
  });

  it('lists each package once, in name order', () => {
    const keys = list().map((c) => `${c.name}@${c.version}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect([...keys].sort((a, b) => a.localeCompare(b, 'en'))).toEqual(keys);
  });

  it('fails when pdf.js carries another core-js than the licence kept for it', () => {
    root = fixtureRoot({ coreJs: '3.52.0' });
    expect(() => componentsOf(shippedIds(root), root)).toThrow(/core-js 3\.52\.0, not 3\.51\.0/);
  });
});

describe('the core-js licence kept in the repository', () => {
  it('is core-js\'s', () => {
    const text = readFileSync(resolve(__dirname, '../../licenses/core-js.LICENSE'), 'utf8');
    expect(text).toMatch(/Denis Pushkarev/);
    expect(text).toMatch(/Permission is hereby granted/);
  });
});

describe('what fails the build', () => {
  let root = '';
  afterEach(() => { if (root) rmSync(root, { recursive: true, force: true }); });

  function fakePackage(name: string, license: string | undefined, licenceFile: boolean): string {
    root = mkdtempSync(join(tmpdir(), 'licences-'));
    const dir = join(root, 'node_modules', name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, version: '1.0.0', license }));
    if (licenceFile) writeFileSync(join(dir, 'LICENSE'), 'Copyright 2026 Someone');
    return join(dir, 'index.js');
  }

  it('a licence not on the list', () => {
    expect(() => componentsOf([fakePackage('strong', 'GPL-2.0-only', true)], root)).toThrow(/GPL-2\.0-only.*ALLOWED_LICENCES/);
  });

  it('no stated licence', () => {
    expect(() => componentsOf([fakePackage('silent', undefined, true)], root)).toThrow(/no stated licence/);
  });

  it('no licence file', () => {
    expect(() => componentsOf([fakePackage('bare', 'MIT', false)], root)).toThrow(/ships no licence file/);
  });

  it('a virtual module it cannot name', () => {
    expect(() => componentsOf(['\0some-plugin:helper'], UI)).toThrow(/cannot name/);
  });
});

describe('commonjsNotice', () => {
  it('reads the quoted notice from the section that names the plugin, and nothing else', () => {
    const licence = [
      '# Vite core license', 'MIT ...', '# Licenses of bundled dependencies', '---------------------------------------',
      '', '## @rollup/plugin-alias, @rollup/plugin-commonjs', 'License: MIT', '',
      '> The MIT License (MIT)', '> ', '> Copyright (c) 2019 RollupJS Plugin Contributors', '>',
      '> Permission is hereby granted, free of charge.', '', '---------------------------------------',
      '', '## other', '> Permission is hereby granted, to someone else.',
    ].join('\n');
    expect(commonjsNotice(licence)).toBe('The MIT License (MIT)\n\nCopyright (c) 2019 RollupJS Plugin Contributors\n\nPermission is hereby granted, free of charge.');
    expect(commonjsNotice('# Vite core license\nnothing bundled')).toBeNull();
  });
});

describe('renderPage', () => {
  const c = (name: string, text: string, licence = 'MIT'): Component =>
    ({ name, version: '1.0.0', licence, url: `https://example.com/${name}`, note: '', texts: [{ file: 'LICENSE', text }] });

  it('shows a text once for every package it covers, and links each package to it', () => {
    const html = renderPage([c('a', 'Same text'), c('b', 'Same text'), c('d', 'Other text', '(MIT OR GPL-3.0-or-later)')]);
    expect(html.match(/<pre>/g)).toHaveLength(2);
    expect(html).toContain('<p class="m">a 1.0.0, b 1.0.0</p>');
    expect(html).toContain('<a href="#t1">MIT</a>');
    expect(html).toContain('<a href="#t2">MIT OR GPL-3.0-or-later</a>');
    expect(html).toContain('<h2>Components (3)</h2>');
  });

  it('escapes what the licence files say', () => {
    const html = renderPage([c('a', 'Copyright <marijn@haverbeke.berlin> & "others"')]);
    expect(html).toContain('Copyright &lt;marijn@haverbeke.berlin&gt; &amp; &quot;others&quot;');
    expect(html).not.toContain('<marijn@');
  });

  it('has no script: it is shown with JavaScript off in the Android app', () => {
    expect(renderPage([c('a', 'x')])).not.toMatch(/<script/i);
  });

  it('keeps the notices\' email addresses out of Cloudflare\'s obfuscation', () => {
    const html = renderPage([c('a', 'Copyright 2018 Marijn Haverbeke <marijn@haverbeke.berlin>')]);
    const body = html.slice(html.indexOf('<body>') + '<body>'.length, html.indexOf('</body>')).trim();
    expect(body.startsWith('<!--email_off-->')).toBe(true);
    expect(body.endsWith('<!--/email_off-->')).toBe(true);
    expect(body.indexOf('marijn@haverbeke.berlin')).toBeGreaterThan(body.indexOf('<!--email_off-->'));
  });
});

describe('the page in each language', () => {
  const c = (name: string): Component =>
    ({ name, version: '1.0.0', licence: 'MIT', url: `https://example.com/${name}`, note: '', texts: [{ file: 'LICENSE', text: 'Permission is hereby granted' }] });
  const locales = join(__dirname, 'i18n', 'locales');

  it("is written for every language the app has, licenses.html staying the English one the apps open", () => {
    const languages = readdirSync(locales).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort();
    expect(Object.keys(PAGE_LANGUAGES).sort()).toEqual(languages);
    expect(pageFile('en')).toBe('licenses.html');
    expect(pageFile('fr')).toBe('licenses-fr.html');
  });

  it("the English page's words are en.json's, word for word", () => {
    expect(renderPage([c('a')])).toBe(renderPage([c('a')], pageWords('en', locales)));
  });

  it("says its language, words its own lines, and keeps the source link and the licence texts as they are", () => {
    for (const lang of Object.keys(PAGE_LANGUAGES)) {
      const words = pageWords(lang, locales);
      const html = renderPage([c('a'), c('b')], words);
      expect(html, lang).toContain(`<html lang="${PAGE_LANGUAGES[lang]}">`);
      expect(html, lang).toContain(`<h1>${words.title}</h1>`);
      expect(html, lang).toContain(`<h2>${words.components.replace('{count}', '2')}</h2>`);
      expect(html, lang).toContain('<a href="https://github.com/pingolindev/note-web-public">https://github.com/pingolindev/note-web-public</a>');
      expect(html, lang).toContain('<pre>Permission is hereby granted</pre>');
      expect(html, lang).not.toMatch(/<script/i);
    }
  });
});
