#!/usr/bin/env node
/**
 * build-pages.mjs — assemble the Cloudflare Pages publish directory.
 *
 * WHY THIS EXISTS (security):
 *   `wrangler pages deploy .` uploads the ENTIRE repo root, which leaked the
 *   server source (e.g. /server/src/db.js was publicly fetchable). Cloudflare
 *   Pages serves any uploaded file verbatim and `_redirects` cannot hide a file
 *   that physically exists in the deployment — so the only real fix is to never
 *   upload non-public files in the first place.
 *
 *   This script copies an EXPLICIT ALLOW-LIST of frontend assets into `dist/`.
 *   Secure by default: if it isn't listed here, it does not ship. Adding a new
 *   public page/asset means adding it to ALLOW below.
 *
 * USAGE:
 *   node scripts/build-pages.mjs           # produces ./dist
 *   npx wrangler pages deploy dist --project-name skooldee --branch=master
 */
import { existsSync, rmSync, mkdirSync, cpSync, readdirSync, statSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';

// Babel lives in scripts/node_modules (see scripts/package.json). Run `npm install`
// inside scripts/ once before building.
const require = createRequire(import.meta.url);
const babel = require('@babel/core');
const presetReact = require('@babel/preset-react');

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'dist');

// Explicit directories that are part of the public site.
const ALLOW_DIRS = ['assets', 'functions', 'screenshots'];

// Explicit individual files (non-HTML) that must be published.
const ALLOW_FILES = ['_headers', '_redirects', 'favicon.svg', 'robots.txt', 'sitemap.xml', 'manifest.json', 'sw.js'];

// Anything matching these is NEVER copied, even if it sits next to allowed files.
// (Defence-in-depth; the allow-list already excludes them, but this makes intent loud.)
const DENY = new Set(['server', 'node_modules', '.git', '.wrangler', '.claude', 'dist', 'scripts']);

function copyInto(name) {
  const src = join(ROOT, name);
  if (!existsSync(src)) { console.warn(`  ! skip (missing): ${name}`); return false; }
  cpSync(src, join(OUT, name), { recursive: true });
  return true;
}

// fresh output dir
if (existsSync(OUT)) rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

let count = 0;

// 1) every top-level *.html page (auto-discovered so new pages are never forgotten)
for (const entry of readdirSync(ROOT)) {
  if (DENY.has(entry)) continue;
  if (entry.toLowerCase().endsWith('.html') && statSync(join(ROOT, entry)).isFile()) {
    if (copyInto(entry)) { count++; console.log(`  + ${entry}`); }
  }
}

// 2) allow-listed directories
for (const d of ALLOW_DIRS) if (copyInto(d)) { count++; console.log(`  + ${d}/`); }

// 3) allow-listed config/meta files
for (const f of ALLOW_FILES) if (copyInto(f)) { count++; console.log(`  + ${f}`); }

/* ------------------------------------------------------------------------
 * 4) Precompile JSX (production only — the source pages keep Babel standalone
 *    for instant-edit local dev).
 *
 *    Every dist/*.html that loads <script type="text/babel" src="*.jsx"> gets:
 *      - its .jsx files compiled with @babel/preset-react (classic runtime)
 *        and concatenated IN ORDER at top level — Babel standalone evals each
 *        file in the shared global scope, so top-level const/let from one file
 *        (e.g. `const { useState } = React` in components.jsx) are visible in
 *        later files. Wrapping files in IIFEs breaks that; don't.
 *      - one concatenated bundle at assets/app.build.js, cache-busted by ?v=<hash>
 *      - the babel-standalone <script> tag removed (≈3 MB + compile time saved)
 * ---------------------------------------------------------------------- */
const JSX_TAG = /[ \t]*<script\s+type="text\/babel"\s+src="([^"]+)"><\/script>\r?\n?/g;
const BABEL_STANDALONE_TAG = /[ \t]*<script\s+src="https:\/\/unpkg\.com\/@babel\/standalone[^"]*"[^>]*><\/script>\r?\n?/;

const bundleCache = new Map(); // joined src list -> { file, hash }

function buildBundle(srcs) {
  const key = srcs.join('|');
  if (bundleCache.has(key)) return bundleCache.get(key);
  const parts = srcs.map((src) => {
    const code = readFileSync(join(ROOT, src), 'utf8');
    const out = babel.transformSync(code, {
      filename: join(ROOT, src),
      presets: [[presetReact, { runtime: 'classic' }]],
      babelrc: false, configFile: false, compact: false,
    }).code;
    return `/* ======== ${src} ======== */\n${out}\n`;
  });
  const js = parts.join('\n');
  const hash = createHash('sha256').update(js).digest('hex').slice(0, 8);
  const file = 'assets/app.build.js';
  writeFileSync(join(OUT, file), js);
  const entry = { file, hash };
  bundleCache.set(key, entry);
  console.log(`  + ${file} (?v=${hash}, ${(js.length / 1024).toFixed(0)} KB, ${srcs.length} jsx files)`);
  return entry;
}

for (const entry of readdirSync(OUT)) {
  if (!entry.toLowerCase().endsWith('.html')) continue;
  const htmlPath = join(OUT, entry);
  let html = readFileSync(htmlPath, 'utf8');
  const srcs = [...html.matchAll(JSX_TAG)].map((m) => m[1]);
  if (!srcs.length) continue;

  const { file, hash } = buildBundle(srcs);
  let first = true;
  html = html.replace(JSX_TAG, () => {
    if (!first) return '';
    first = false;
    return `  <script src="${file}?v=${hash}"></script>\n`;
  });
  html = html.replace(BABEL_STANDALONE_TAG, '');
  writeFileSync(htmlPath, html);
  console.log(`  ~ ${entry}: ${srcs.length} text/babel tags -> ${file}, babel-standalone removed`);
}

// the .jsx sources are no longer referenced by any deployed page — don't ship them
if (bundleCache.size) {
  for (const f of readdirSync(join(OUT, 'assets'))) {
    if (f.endsWith('.jsx')) unlinkSync(join(OUT, 'assets', f));
  }
  console.log('  - assets/*.jsx removed from dist (compiled into bundle)');
}

console.log(`\n✅ Built ${OUT} (${count} entries). /server is NOT included.`);
