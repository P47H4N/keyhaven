// Release consistency checks, run by CI and before every release:
//   node tools/check.mjs
// 1. manifest.json, package.json and package-lock.json have the same version, and CHANGELOG.md has
//    a "## [<version>]" section for it.
// 2. The bn and en locale files have exactly the same message keys, every message is non-empty,
//    and every __MSG_x__ used in manifest.json exists.
// 3. lib/vendor/hash-wasm-argon2.umd.min.js is byte-identical to the npm package (when installed),
//    so reviewers can trust the vendored minified file.
// 4. Every file the HTML pages load exists (catches a broken build after moving files).
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const json = (p) => JSON.parse(read(p));
const errors = [];
const fail = (msg) => errors.push(msg);

// 1. versions
const manifest = json('manifest.json');
const pkg = json('package.json');
const lock = json('package-lock.json');
const v = manifest.version;
if (pkg.version !== v) fail(`package.json version ${pkg.version} != manifest.json ${v}`);
if (lock.version !== v || lock.packages?.['']?.version !== v) fail(`package-lock.json version != manifest.json ${v}`);
if (!read('CHANGELOG.md').includes(`## [${v}]`)) fail(`CHANGELOG.md has no "## [${v}]" section`);
const tag = process.env.GITHUB_REF_TYPE === 'tag' ? process.env.GITHUB_REF_NAME : null;
if (tag && tag !== `v${v}`) fail(`git tag ${tag} does not match manifest version v${v}`);

// 2. locales
const locales = readdirSync(join(ROOT, '_locales'));
const msgs = Object.fromEntries(locales.map((l) => [l, json(`_locales/${l}/messages.json`)]));
const base = msgs[manifest.default_locale];
if (!base) fail(`default_locale "${manifest.default_locale}" has no messages.json`);
for (const [l, m] of Object.entries(msgs)) {
  for (const k of Object.keys(base || {})) if (!m[k]) fail(`_locales/${l}: missing "${k}"`);
  for (const k of Object.keys(m)) {
    if (base && !base[k]) fail(`_locales/${l}: "${k}" is not in the default locale`);
    if (!String(m[k]?.message || '').trim()) fail(`_locales/${l}: "${k}" is empty`);
  }
}
for (const [, key] of JSON.stringify(manifest).matchAll(/__MSG_(\w+)__/g)) {
  if (base && !base[key]) fail(`manifest.json uses __MSG_${key}__ but it is not defined`);
}

// 3. vendored hash-wasm
const vendored = join(ROOT, 'lib/vendor/hash-wasm-argon2.umd.min.js');
const upstream = join(ROOT, 'node_modules/hash-wasm/dist/argon2.umd.min.js');
if (existsSync(upstream)) {
  const h = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
  if (h(vendored) !== h(upstream)) fail('lib/vendor/hash-wasm-argon2.umd.min.js differs from node_modules/hash-wasm');
}

// 4. files referenced by extension pages
const pages = [];
const walk = (dir) => {
  for (const e of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    const p = `${dir}/${e.name}`;
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.html')) pages.push(p);
  }
};
for (const d of ['popup', 'options', 'passkey', 'offscreen', 'pages']) if (existsSync(join(ROOT, d))) walk(d);
for (const page of pages) {
  for (const [, ref] of read(page).matchAll(/(?:src|href)="([^"#:]+)"/g)) {
    if (!existsSync(join(ROOT, dirname(page), ref))) fail(`${page}: missing ${ref}`);
  }
}

if (errors.length) {
  console.error(`check failed:\n  - ${errors.join('\n  - ')}`);
  process.exit(1);
}
console.log(`check ok: v${v}, locales ${locales.join('/')}, ${pages.length} pages`);
