import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isFillAllowed, siteKey } from '../lib/domain.js';
import { parseCsv, parseChromeExport } from '../lib/csv.js';
import { generatePassword, passwordStrength } from '../lib/generator.js';

test('autofill: exact site only (PRD F8 acceptance)', () => {
  const e = 'https://paypal.com';
  assert.equal(isFillAllowed(e, 'https://paypal.com/signin'), true);
  assert.equal(isFillAllowed(e, 'https://www.paypal.com/signin'), true);
  assert.equal(isFillAllowed(e, 'https://paypa1.com/'), false);
  assert.equal(isFillAllowed(e, 'https://paypal.com.evil.net/'), false);
  assert.equal(isFillAllowed(e, 'https://evil.net/paypal.com'), false);
  assert.equal(isFillAllowed(e, 'https://login.paypal.com/'), false);
  assert.equal(isFillAllowed(e, 'http://paypal.com/'), false); // HTTPS only
  assert.equal(isFillAllowed('paypal.com', 'https://paypal.com/'), true); // typed without scheme
  assert.equal(isFillAllowed('android://abc@com.paypal', 'https://paypal.com/'), false);
});

test('siteKey normalises case and www', () => {
  assert.equal(siteKey('https://WWW.Example.COM/path'), 'example.com');
  assert.equal(siteKey('not a url at all'), null);
});

test('CSV parser handles quotes, commas, newlines and BOM', () => {
  const rows = parseCsv('﻿a,b\r\n"x, y","line1\nline2"\n"he said ""hi""",z\n');
  assert.deepEqual(rows, [['a', 'b'], ['x, y', 'line1\nline2'], ['he said "hi"', 'z']]);
});

test('Chrome export is converted, rows without url/password are skipped', () => {
  const csv = 'name,url,username,password,note\n'
    + 'gmail.com,https://accounts.google.com/,me@gmail.com,"p,ss",\n'
    + 'empty,https://x.com/,u,,\n';
  const { entries, skipped } = parseChromeExport(csv);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].password, 'p,ss');
  assert.equal(entries[0].username, 'me@gmail.com');
  assert.equal(skipped, 1);
  assert.throws(() => parseChromeExport('foo,bar\n1,2'), { message: 'CSV_FORMAT' });
});

test('1,000-entry CSV parses quickly (PRD F6 acceptance)', () => {
  let csv = 'name,url,username,password,note\n';
  for (let i = 0; i < 1000; i++) csv += `site${i},https://site${i}.com/,user${i},pass${i},\n`;
  const t = performance.now();
  assert.equal(parseChromeExport(csv).entries.length, 1000);
  assert.ok(performance.now() - t < 1000);
});

test('generator respects length and character sets', () => {
  for (let i = 0; i < 50; i++) {
    const p = generatePassword({ length: 20 });
    assert.equal(p.length, 20);
    assert.match(p, /[a-z]/);
    assert.match(p, /[A-Z]/);
    assert.match(p, /[0-9]/);
    assert.match(p, /[^a-zA-Z0-9]/);
  }
  assert.match(generatePassword({ length: 12, upper: false, symbols: false }), /^[a-z0-9]{12}$/);
});

test('strength meter ranks weak below strong', () => {
  assert.ok(passwordStrength('password123').score <= 1);
  assert.ok(passwordStrength(generatePassword({ length: 20 })).score >= 3);
});
