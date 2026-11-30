import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sha1Hex, parseRange, checkPasswords, RANGE_URL } from '../lib/breach.js';

test('sha1Hex matches the known hash of "password"', async () => {
  assert.equal(await sha1Hex('password'), '5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8');
});

test('parseRange drops padding rows', () => {
  const m = parseRange('ABC:3\r\nDEF:0\nxyz:12\n');
  assert.deepEqual([...m], [['ABC', 3], ['XYZ', 12]]);
});

test('checkPasswords sends only the 5-char prefix and matches locally', async () => {
  const urls = [];
  const fakeFetch = async (url, opts) => {
    urls.push(url);
    assert.equal(opts.headers['Add-Padding'], 'true');
    const body = url.endsWith('5BAA6') ? '1E4C9B93F3F0682250B6CF8331B7EE68FD8:9545824\nAAAA:0' : 'FFFF:1';
    return { ok: true, text: async () => body };
  };
  const r = await checkPasswords(['password', 'password', 'x9!Long-unique-Pass', ''], fakeFetch);
  assert.equal(r.get('password'), 9545824);
  assert.equal(r.get('x9!Long-unique-Pass'), 0);
  assert.equal(urls.length, 2); // duplicates and empty passwords not sent twice
  for (const u of urls) assert.match(u, new RegExp(`^${RANGE_URL}[0-9A-F]{5}$`));
});

test('checkPasswords fails on HTTP error', async () => {
  await assert.rejects(checkPasswords(['a'], async () => ({ ok: false, status: 503 })), /HTTP_503/);
});

import { slimCatalog, breachesForSite } from '../lib/breach.js';

test('site breaches: match site and subdomains, skip fabricated, newest first', () => {
  const cat = slimCatalog([
    { Name: 'LinkedIn', Domain: 'linkedin.com', BreachDate: '2012-05-05', PwnCount: 164611595, DataClasses: ['Passwords'], IsVerified: true },
    { Name: 'LinkedInScrape', Domain: 'www.LinkedIn.com', BreachDate: '2021-04-08', PwnCount: 5 },
    { Name: 'Fake', Domain: 'linkedin.com', IsFabricated: true },
    { Name: 'NoDomain', Domain: '' },
    { Name: 'Evil', Domain: 'notlinkedin.com' },
  ]);
  assert.deepEqual(breachesForSite('linkedin.com', cat).map((b) => b.name), ['LinkedInScrape', 'LinkedIn']);
  assert.deepEqual(breachesForSite('uk.linkedin.com', cat).map((b) => b.name), ['LinkedInScrape', 'LinkedIn']);
  assert.deepEqual(breachesForSite('example.com', cat), []);
  assert.equal(breachesForSite('linkedin.com', cat)[1].verified, true);
});
