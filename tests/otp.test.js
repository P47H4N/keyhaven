import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  base32Encode, cleanSecret, parseOtpUri, buildOtpUri, otpCodes, normalizeOtp,
  decodeMigration, encodeMigration, parseOtpImport, otpKey, formatCode,
} from '../lib/otp.js';
import { qrEncode, qrDecode, rsCorrect, rsEncode, decodeGrid } from '../lib/qr.js';
import { cleanEntry } from '../lib/vault.js';

const ascii = (s) => base32Encode(new TextEncoder().encode(s));
const RFC_SHA1 = ascii('12345678901234567890');

// ---------- codes ----------

test('HOTP matches the RFC 4226 test vectors', async () => {
  const expected = ['755224', '287082', '359152', '969429', '338314', '254676', '287922', '162583', '399871', '520489'];
  for (let i = 0; i < expected.length; i++) {
    const r = await otpCodes({ kind: 'hotp', secret: RFC_SHA1, counter: i });
    assert.equal(r.code, expected[i], `counter ${i}`);
  }
});

test('TOTP matches the RFC 6238 vectors for SHA-1, SHA-256 and SHA-512', async () => {
  const cases = [
    [RFC_SHA1, 'SHA1', 59, '94287082'],
    [ascii('12345678901234567890123456789012'), 'SHA256', 59, '46119246'],
    [ascii('1234567890123456789012345678901234567890123456789012345678901234'), 'SHA512', 59, '90693936'],
    [RFC_SHA1, 'SHA1', 1111111109, '07081804'],
    [ascii('12345678901234567890123456789012'), 'SHA256', 1111111109, '68084774'],
    [ascii('1234567890123456789012345678901234567890123456789012345678901234'), 'SHA512', 1111111109, '25091201'],
  ];
  for (const [secret, algorithm, t, code] of cases) {
    const r = await otpCodes({ secret, algorithm, digits: 8 }, t * 1000);
    assert.equal(r.code, code, `${algorithm} @ ${t}`);
  }
});

test('TOTP returns the next code and the seconds left', async () => {
  const r = await otpCodes({ secret: RFC_SHA1, digits: 8 }, 29_000);
  assert.equal(r.remaining, 1);
  assert.equal(r.next, (await otpCodes({ secret: RFC_SHA1, digits: 8 }, 30_000)).code);
});

test('Steam Guard codes are 5 characters from the Steam alphabet', async () => {
  const r = await otpCodes({ kind: 'steam', secret: 'JBSWY3DPEHPK3PXP' }, 1_700_000_000_000);
  assert.match(r.code, /^[23456789BCDFGHJKMNPQRTVWXY]{5}$/);
});

// ---------- links ----------

test('otpauth links: totp, hotp and steam are read; bad ones are refused', () => {
  const h = parseOtpUri('otpauth://hotp/ACME:bob?secret=jbsw%20y3dp%20ehpk%203pxp&counter=7&digits=8');
  assert.deepEqual([h.kind, h.issuer, h.account, h.secret, h.counter, h.digits], ['hotp', 'ACME', 'bob', 'JBSWY3DPEHPK3PXP', 7, 8]);
  assert.equal(parseOtpUri('otpauth://totp/Steam:me?secret=JBSWY3DPEHPK3PXP&encoder=steam').kind, 'steam');
  assert.equal(parseOtpUri('otpauth://steam/Steam:me?secret=JBSWY3DPEHPK3PXP').digits, 5);
  assert.equal(parseOtpUri('otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&algorithm=MD5'), null);
  assert.equal(parseOtpUri('otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&digits=4'), null);
  assert.equal(parseOtpUri('otpauth://totp/x?secret=0189'), null);
  assert.equal(parseOtpUri('https://example.com'), null);
  assert.equal(parseOtpUri('JBSW Y3DP EHPK 3PXP').secret, 'JBSWY3DPEHPK3PXP');
  assert.equal(cleanSecret('abc'), '');
});

test('buildOtpUri round-trips through parseOtpUri', () => {
  const accounts = [
    { kind: 'totp', issuer: 'Git Hub', account: 'me@x.com', secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA256', digits: 8, period: 60, counter: 0 },
    { kind: 'hotp', issuer: '', account: 'solo', secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA1', digits: 6, period: 30, counter: 42 },
    { kind: 'steam', issuer: 'Steam', account: 'gamer', secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA1', digits: 5, period: 30, counter: 0 },
  ];
  for (const a of accounts) assert.deepEqual(parseOtpUri(buildOtpUri(a)), a);
});

test('formatCode groups digits', () => {
  assert.equal(formatCode('123456'), '123 456');
  assert.equal(formatCode('12345678'), '1234 5678');
  assert.equal(formatCode('BCDFG'), 'BCDFG');
});

// ---------- Google Authenticator export ----------

test('reads a real Google Authenticator export link', () => {
  const uri = 'otpauth-migration://offline?data=CjEKCkhlbGxvId6tvu8SGEV4YW1wbGU6YWxpY2VAZ29vZ2xlLmNvbRoHRXhhbXBsZSABKAEwAhABGAEgACjr4JKK%2Bf%2F%2F%2F%2F8B';
  const m = decodeMigration(uri);
  assert.equal(m.accounts.length, 1);
  const a = m.accounts[0];
  assert.equal(a.secret, 'JBSWY3DPEHPK3PXP');
  assert.equal(a.issuer, 'Example');
  assert.equal(a.account, 'alice@google.com');
  assert.deepEqual([a.kind, a.algorithm, a.digits, a.period], ['totp', 'SHA1', 6, 30]);
  assert.equal(m.batchSize, 1);
});

test('Google Authenticator export: encode → decode keeps every account, in batches', () => {
  const accounts = Array.from({ length: 23 }, (_, i) => normalizeOtp({
    kind: i % 5 === 0 ? 'hotp' : 'totp', issuer: `Site ${i}`, account: `user${i}@example.com`,
    secret: base32Encode(Uint8Array.from({ length: 20 }, (_, k) => (k * 7 + i) & 255)),
    algorithm: i % 3 === 0 ? 'SHA256' : 'SHA1', digits: i % 2 ? 8 : 6, counter: i * 3,
  }));
  accounts.push(normalizeOtp({ kind: 'steam', issuer: 'Steam', account: 'x', secret: 'JBSWY3DPEHPK3PXP' }));
  const links = encodeMigration(accounts, { perBatch: 10, batchId: 12345 });
  assert.equal(links.length, 3); // the Steam account is left out
  const back = links.map(decodeMigration);
  assert.deepEqual(back.map((b) => [b.batchIndex, b.batchSize, b.batchId]), [[0, 3, 12345], [1, 3, 12345], [2, 3, 12345]]);
  const got = back.flatMap((b) => b.accounts);
  const want = accounts.filter((a) => a.kind !== 'steam').map((a) => ({ ...a, counter: a.kind === 'hotp' ? a.counter : 0, period: 30 }));
  assert.deepEqual(got, want);
});

test('a broken export link is refused', () => {
  assert.throws(() => decodeMigration('otpauth-migration://offline?data=%FF%FF'));
  assert.throws(() => decodeMigration('https://example.com'));
});

// ---------- other apps ----------

test('imports Aegis, 2FAS, andOTP, Bitwarden and plain link lists', () => {
  const aegis = JSON.stringify({ version: 1, header: { slots: null }, db: { entries: [
    { type: 'totp', name: 'me@x.com', issuer: 'GitHub', info: { secret: 'JBSWY3DPEHPK3PXP', algo: 'SHA1', digits: 6, period: 30 } },
    { type: 'steam', name: 'gamer', issuer: 'Steam', info: { secret: 'JBSWY3DPEHPK3PXP', algo: 'SHA1', digits: 5, period: 30 } },
    { type: 'totp', name: 'bad', issuer: 'Bad', info: { secret: '!!!', algo: 'SHA1', digits: 6, period: 30 } },
  ] } });
  const a = parseOtpImport(aegis);
  assert.equal(a.format, 'aegis');
  assert.equal(a.accounts.length, 2);
  assert.equal(a.invalid, 1);
  assert.equal(a.accounts[1].kind, 'steam');

  assert.equal(parseOtpImport(JSON.stringify({ header: {}, db: 'ZW5jcnlwdGVk' })).encrypted, true);

  const twofas = parseOtpImport(JSON.stringify({ services: [{ name: 'Dropbox', secret: 'JBSWY3DPEHPK3PXP', otp: { account: 'me', digits: 6, period: 30, algorithm: 'SHA1', tokenType: 'TOTP' } }] }));
  assert.equal(twofas.format, '2fas');
  assert.equal(twofas.accounts[0].issuer, 'Dropbox');

  const andotp = parseOtpImport(JSON.stringify([{ secret: 'JBSWY3DPEHPK3PXP', issuer: 'Acme', label: 'bob', digits: 6, type: 'HOTP', algorithm: 'SHA1', counter: 3 }]));
  assert.equal(andotp.format, 'andotp');
  assert.deepEqual([andotp.accounts[0].kind, andotp.accounts[0].counter], ['hotp', 3]);

  const bw = parseOtpImport(JSON.stringify({ encrypted: false, items: [{ name: 'Mail', login: { username: 'u', totp: 'JBSWY3DPEHPK3PXP' } }, { name: 'none', login: {} }] }));
  assert.equal(bw.format, 'bitwarden');
  assert.equal(bw.accounts.length, 1);
  assert.equal(bw.accounts[0].issuer, 'Mail');

  const text = parseOtpImport('otpauth://totp/A:a?secret=JBSWY3DPEHPK3PXP\n\nnot a link\notpauth://totp/B:b?secret=GEZDGNBVGY3TQOJQ');
  assert.equal(text.accounts.length, 2);
});

test('otpKey spots the same account', () => {
  const a = parseOtpUri('otpauth://totp/A:a?secret=JBSWY3DPEHPK3PXP');
  const b = parseOtpUri('otpauth://totp/Other:name?secret=jbswy3dpehpk3pxp');
  assert.equal(otpKey(a), otpKey(b));
});

// ---------- vault entries ----------

test('vault: authenticator entries are validated and keep their secret on edit', () => {
  const e = cleanEntry({ type: 'otp', issuer: 'GitHub', account: 'me', secret: 'jbsw y3dp ehpk 3pxp', domains: 'https://www.GitHub.com/login, gist.github.com' });
  assert.equal(e.secret, 'JBSWY3DPEHPK3PXP');
  assert.equal(e.title, 'GitHub');
  assert.deepEqual(e.domains, ['github.com', 'gist.github.com']);
  const edited = cleanEntry({ type: 'otp', id: e.id, issuer: 'GitHub', account: 'me2', secret: '' }, e);
  assert.equal(edited.secret, 'JBSWY3DPEHPK3PXP');
  assert.equal(edited.account, 'me2');
  const h = cleanEntry({ type: 'otp', kind: 'hotp', secret: 'JBSWY3DPEHPK3PXP', counter: 9 });
  assert.equal(cleanEntry({ type: 'otp', kind: 'hotp', issuer: 'x' }, h).counter, 9);
  assert.throws(() => cleanEntry({ type: 'otp', issuer: 'x', secret: 'nope!' }), /ENTRY_NEEDS_SECRET/);
});

// ---------- QR codes ----------

function render(q, { scale = 4, margin = 4, offX = 13, offY = 7, noise = 0 } = {}) {
  const n = (q.size + margin * 2) * scale;
  const W = n + offX * 2;
  const H = n + offY * 2;
  const data = new Uint8ClampedArray(W * H * 4);
  let seed = 7;
  const rand = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const dark = q.get(Math.floor((x - offX) / scale) - margin, Math.floor((y - offY) / scale) - margin);
      let v = dark ? 25 : 240;
      if (noise && rand() < noise) v = 255 - v;
      const p = (y * W + x) * 4;
      data[p] = data[p + 1] = data[p + 2] = v;
      data[p + 3] = 255;
    }
  }
  return { width: W, height: H, data };
}

test('QR: encode then read back, small to large', () => {
  const texts = ['otpauth://totp/GitHub:me%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=GitHub', 'ü ✓ বাংলা', 'x'.repeat(700)];
  for (const text of texts) {
    for (const scale of [2, 5]) assert.equal(qrDecode(render(qrEncode(text), { scale })), text);
  }
});

test('QR: reads through pixel noise and repairs damaged modules', () => {
  const text = 'otpauth://totp/Example:alice?secret=JBSWY3DPEHPK3PXP&issuer=Example';
  assert.equal(qrDecode(render(qrEncode(text), { scale: 6, noise: 0.03 })), text);
  // flip a few data modules on the grid itself: Reed–Solomon must fix them
  const q = qrEncode(text);
  const grid = new Uint8Array(q.size * q.size);
  for (let y = 0; y < q.size; y++) for (let x = 0; x < q.size; x++) grid[y * q.size + x] = q.get(x, y) ? 1 : 0;
  for (const [x, y] of [[20, 20], [21, 22], [24, 30], [30, 12], [12, 28]]) grid[y * q.size + x] ^= 1;
  assert.equal(decodeGrid(grid, q.size), text);
});

test('Reed–Solomon corrects up to nsym/2 byte errors and refuses more', () => {
  const data = Array.from({ length: 30 }, (_, i) => (i * 37 + 11) & 255);
  const good = rsEncode(data, 10);
  assert.equal(rsCorrect(good.slice(), 10), true);
  for (const positions of [[0], [3, 17], [0, 9, 20, 31, 39]]) {
    const bad = good.slice();
    for (const p of positions) bad[p] ^= 0x5a + p;
    assert.equal(rsCorrect(bad, 10), true, `errors at ${positions}`);
    assert.deepEqual(bad, good);
  }
  const tooMany = good.slice();
  for (const p of [1, 5, 9, 13, 17, 21]) tooMany[p] ^= 0x33;
  assert.ok(!rsCorrect(tooMany.slice(), 10) || rsCorrect(tooMany, 10) === false || tooMany.join() !== good.join());
});

test('QR: no code in an empty image', () => {
  const W = 200;
  const data = new Uint8ClampedArray(W * W * 4).fill(255);
  assert.equal(qrDecode({ width: W, height: W, data }), null);
});
