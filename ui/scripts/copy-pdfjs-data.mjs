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
 * Copy the files pdf.js reads at run time into `dist/assets/pdfjs-<version>/`.
 *
 * The PDF viewer (lib/pdfView.ts) gets its code through the bundle, but pdf.js
 * also fetches data by URL while it reads a document: the Adobe character maps
 * (East Asian text in fonts that use them), the standard fonts (text in fonts a
 * PDF does not embed), its WebAssembly image decoders (JPEG 2000, JBIG2: common
 * in scans) and an ICC profile. They are not modules, so Vite does not emit them.
 *
 * Why under assets/, in a folder named for the version. nginx serves assets/ as
 * immutable; these names carry no hash, so the version in the path is what
 * makes that true: a pdf.js upgrade is a new folder. Android serves the app
 * only from the copy in the APK (note-android WebAppAssets), which is all of
 * dist/, so they are there too.
 *
 * What is left out: the decoders' non-WebAssembly fallbacks (every browser this
 * build targets runs WebAssembly, and the page's CSP allows it) and QuickJS
 * (scripts inside PDFs; the viewer runs none). Each folder keeps its licence
 * files next to the files they cover.
 *
 * scripts/inject-sw-precache.mjs keeps the character maps and fonts (2.5 MB,
 * needed by few documents) out of the offline precache; the decoders go in.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const UI = join(dirname(fileURLToPath(import.meta.url)), '..');
const PKG = join(UI, 'node_modules', 'pdfjs-dist');
const { version } = JSON.parse(readFileSync(join(PKG, 'package.json'), 'utf-8'));
const OUT = join(UI, 'dist', 'assets', `pdfjs-${version}`);

if (!existsSync(join(UI, 'dist', 'index.html'))) {
  console.error('copy-pdfjs-data: dist/index.html missing — did vite build run?');
  process.exit(1);
}

/** [folder, files to take (a test on the name)] */
const FOLDERS = [
  ['cmaps', (n) => n.endsWith('.bcmap') || n === 'LICENSE'],
  ['standard_fonts', (n) => /\.(pfb|ttf)$/.test(n) || n.startsWith('LICENSE_')],
  ['wasm', (n) => ['jbig2.wasm', 'openjpeg.wasm', 'qcms_bg.wasm'].includes(n)
    || /^LICENSE_(PDFJS_)?(JBIG2|OPENJPEG|QCMS)$/.test(n)],
  ['iccs', (n) => n.endsWith('.icc') || n === 'LICENSE'],
];

rmSync(OUT, { recursive: true, force: true });
let count = 0;
for (const [folder, take] of FOLDERS) {
  const from = join(PKG, folder);
  const names = readdirSync(from).filter(take);
  if (!names.length) {
    console.error(`copy-pdfjs-data: nothing to copy from ${folder}/ — pdfjs-dist changed its layout?`);
    process.exit(1);
  }
  mkdirSync(join(OUT, folder), { recursive: true });
  for (const name of names) {
    copyFileSync(join(from, name), join(OUT, folder, name));
    count++;
  }
}
copyFileSync(join(PKG, 'LICENSE'), join(OUT, 'LICENSE'));

// The decoders pdf.js asks for by name: a rename upstream must fail the build,
// not every scanned PDF.
for (const name of ['jbig2.wasm', 'openjpeg.wasm', 'qcms_bg.wasm']) {
  if (!existsSync(join(OUT, 'wasm', name))) {
    console.error(`copy-pdfjs-data: wasm/${name} missing`);
    process.exit(1);
  }
}
console.log(`copy-pdfjs-data: ${count + 1} files into assets/pdfjs-${version}/`);
