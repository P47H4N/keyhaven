// Builds store-ready copies for Chrome, Edge and Firefox into dist/<browser>/ and dist/securevault-<browser>.zip.
//   node tools/build.mjs            → all three
//   node tools/build.mjs firefox    → one
// Chrome and Edge use the same Manifest V3 package. Firefox needs a background page instead of a
// service worker, a gecko id, and no "offscreen" permission (the code falls back by itself).
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync, readdirSync } from 'node:fs';
import { deflateRawSync, crc32 } from 'node:zlib';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const DIST = join(ROOT, 'dist');
const PARTS = ['_locales', 'background', 'content', 'icons', 'lib', 'offscreen', 'options', 'pages', 'passkey', 'popup', 'ui'];
const targets = process.argv.slice(2).length ? process.argv.slice(2) : ['chrome', 'edge', 'firefox'];

function manifestFor(browser) {
  const m = JSON.parse(readFileSync(join(ROOT, 'manifest.json'), 'utf8'));
  if (browser !== 'firefox') return m;
  delete m.minimum_chrome_version;
  m.background = { scripts: ['background/service-worker.js'], type: 'module' };
  m.permissions = m.permissions.filter((p) => p !== 'offscreen');
  m.browser_specific_settings = { gecko: { id: 'securevault@mahfuz4223.github.io', strict_min_version: '128.0' } };
  return m;
}

// Deterministic zip: entries sorted, "dir/file" paths (Firefox's store rejects "dir\file"),
// one fixed timestamp, no extra fields. The same source always gives byte-identical zips on
// any OS, so anyone can rebuild a release and compare its SHA-256 (see .gitattributes: LF only).
const DOS_TIME = 0;                                // 00:00:00
const DOS_DATE = ((2020 - 1980) << 9) | (1 << 5) | 1; // 2020-01-01

function listFiles(dir, prefix = '') {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? listFiles(join(dir, e.name), `${prefix}${e.name}/`) : [`${prefix}${e.name}`]))
    .sort();
}

function zipDir(dir) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const name of listFiles(dir)) {
    const data = readFileSync(join(dir, ...name.split('/')));
    const packed = deflateRawSync(data, { level: 9 });
    const crc = crc32(data);
    const nameBuf = Buffer.from(name, 'utf8');
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(0x0800, 6); // UTF-8 names
    head.writeUInt16LE(8, 8);      // deflate
    head.writeUInt16LE(DOS_TIME, 10);
    head.writeUInt16LE(DOS_DATE, 12);
    head.writeUInt32LE(crc, 14);
    head.writeUInt32LE(packed.length, 18);
    head.writeUInt32LE(data.length, 22);
    head.writeUInt16LE(nameBuf.length, 26);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(0x0800, 8);
    cen.writeUInt16LE(8, 10);
    cen.writeUInt16LE(DOS_TIME, 12);
    cen.writeUInt16LE(DOS_DATE, 14);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(packed.length, 20);
    cen.writeUInt32LE(data.length, 24);
    cen.writeUInt16LE(nameBuf.length, 28);
    cen.writeUInt32LE(offset, 42);
    locals.push(head, nameBuf, packed);
    centrals.push(cen, nameBuf);
    offset += head.length + nameBuf.length + packed.length;
  }
  const central = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(centrals.length / 2, 8);
  end.writeUInt16LE(centrals.length / 2, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, central, end]);
}

for (const browser of targets) {
  const out = join(DIST, browser);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  for (const p of PARTS) cpSync(join(ROOT, p), join(out, p), { recursive: true });
  if (browser === 'firefox') rmSync(join(out, 'offscreen'), { recursive: true, force: true });
  writeFileSync(join(out, 'manifest.json'), `${JSON.stringify(manifestFor(browser), null, 2)}\n`);
  writeFileSync(join(DIST, `securevault-${browser}.zip`), zipDir(out));
  console.log(`${browser}: dist/${browser}/ and dist/securevault-${browser}.zip`);
}
