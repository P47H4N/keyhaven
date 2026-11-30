// Lists Bengali UI text that has no English translation in lib/i18n-en.js yet.
//   node tools/i18n-missing.mjs        → prints the missing keys as JSON
// A missing key is not an error (the UI shows Bengali), so this is a helper, not a check.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EN } from '../lib/i18n-en.js';
import { FIELD_TYPES, BANK_KINDS, WIFI_SECURITY } from '../lib/itemtypes.js';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const BN = /[ঀ-৿]/;
const found = new Set();
const files = [];
for (const dir of ['lib', 'popup', 'options', 'pages', 'passkey']) {
  for (const f of readdirSync(join(ROOT, dir))) if (/\.(js|html)$/.test(f) && f !== 'i18n-en.js') files.push(join(dir, f));
}
for (const f of files) {
  const s = readFileSync(join(ROOT, f), 'utf8');
  for (const m of s.matchAll(/\bt\('((?:[^'\\]|\\.)*)'/g)) found.add(m[1]);
  if (f.endsWith('.html')) {
    for (const m of s.matchAll(/>([^<>]*[ঀ-৿][^<>]*)</g)) found.add(m[1].trim());
    for (const m of s.matchAll(/(?:placeholder|title|aria-label)="([^"]*[ঀ-৿][^"]*)"/g)) found.add(m[1].trim());
  }
  if (f.endsWith('ui.js')) for (const m of s.matchAll(/^ {2}[A-Z_]+: '([^']+)',/gm)) found.add(m[1]);
}
for (const v of Object.values(FIELD_TYPES)) {
  found.add(v.label);
  for (const f of v.fields) { found.add(f.label); if (f.placeholder) found.add(f.placeholder); }
}
for (const [, l] of [...BANK_KINDS, ...WIFI_SECURITY]) found.add(l);
const missing = [...found].filter((k) => k && BN.test(k) && !(k in EN));
console.log(JSON.stringify(missing, null, 1));
console.error(`${missing.length} missing`);
