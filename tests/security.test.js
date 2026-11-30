import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildReport, similarKey, isInsecureUrl, gradeOf, pushHistory, trendOf, changePasswordUrl,
} from '../lib/security.js';
import { checkHashes, sha1Hex } from '../lib/breach.js';
import { cleanEntry } from '../lib/vault.js';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-11-29T12:00:00Z');
const STRONG = 'kQ7#vL2!pZ9@wX4$mN8^';

let n = 0;
function login(over = {}) {
  const id = over.id || `id${++n}`;
  // Letters differ per login, so test passwords are not "similar" to each other.
  const tail = String.fromCharCode(97 + (n % 26)) + String.fromCharCode(97 + Math.floor(n / 26) % 26);
  const e = { id, url: 'https://example.com', title: 'Example', username: 'me', password: `${STRONG}${tail}Q${tail}`, pwChangedAt: NOW - DAY, createdAt: NOW - DAY, ...over };
  return { ...e, summary: { id, title: e.title, site: e.url, url: e.url } };
}
const kinds = (r, id) => r.items.find((x) => x.id === id)?.risks.map((x) => x.kind) || [];

test('an all-strong vault scores 100 / A with no items at risk', () => {
  const r = buildReport({ items: [login({ url: 'https://a.com' }), login({ url: 'https://b.com' })], now: NOW });
  assert.equal(r.score, 100);
  assert.equal(r.grade, 'A');
  assert.equal(r.atRisk, 0);
});

test('weak, reused and similar passwords are found and grouped', () => {
  const a = login({ url: 'https://a.com', password: 'abc' });
  const b = login({ url: 'https://b.com', password: 'Summer2023!' });
  const c = login({ url: 'https://c.com', password: 'Summer2023!' });
  const d = login({ url: 'https://d.com', password: 'summer2024' });
  const r = buildReport({ items: [a, b, c, d], now: NOW });
  assert.ok(kinds(r, a.id).includes('weak'));
  assert.ok(kinds(r, b.id).includes('reused'));
  assert.deepEqual(r.groups.reused, [[b.id, c.id]]);
  assert.ok(kinds(r, d.id).includes('similar'));
  assert.ok(!kinds(r, d.id).includes('reused'));
  assert.equal(r.groups.similar.length, 1);
  assert.equal(r.groups.similar[0].length, 3);
});

test('leaked passwords are critical and sort first', () => {
  const safe = login({ url: 'https://old.com', pwChangedAt: NOW - 800 * DAY });
  const leaked = login({ url: 'https://x.com' });
  const r = buildReport({ items: [safe, leaked], leakCounts: new Map([[leaked.id, 1234]]), now: NOW });
  assert.equal(r.items[0].id, leaked.id);
  assert.equal(r.items[0].sev, 'critical');
  assert.equal(r.items[0].risks[0].count, 1234);
  assert.equal(r.counts.critical, 1);
  assert.ok(kinds(r, safe.id).includes('old'));
});

test('site hacked after the password was set is critical; before is only info', () => {
  const catalog = [{ name: 'Ex', title: 'Ex', domain: 'example.com', breachDate: '2025-06-01', dataClasses: ['Passwords'] }];
  const before = login({ url: 'https://login.example.com', pwChangedAt: Date.parse('2024-01-01') });
  const after = login({ url: 'https://example.com', username: 'other', pwChangedAt: Date.parse('2026-01-01') });
  const r = buildReport({ items: [before, after], catalog, now: NOW });
  assert.ok(kinds(r, before.id).includes('hackedAfter'));
  assert.ok(kinds(r, after.id).includes('hackedBefore'));
  assert.equal(r.items.find((x) => x.id === after.id).sev, null); // info does not count
});

test('insecure http, missing 2FA, duplicates and important-site age', () => {
  const http = login({ url: 'http://shop.example.org' });
  const local = login({ url: 'http://localhost:3000', title: 'dev' });
  const gh = login({ url: 'https://github.com', title: 'GitHub' });
  const gh2 = login({ url: 'https://github.com', title: 'GitHub 2', totp: 'otpauth://totp/x?secret=JBSWY3DPEHPK3PXP' });
  const paypal = login({ url: 'https://paypal.com', username: 'p', pwChangedAt: NOW - 200 * DAY });
  const r = buildReport({ items: [http, local, gh, gh2, paypal], oldPasswordDays: 365, now: NOW });
  assert.ok(kinds(r, http.id).includes('insecure'));
  assert.ok(!kinds(r, local.id).includes('insecure'));
  assert.ok(kinds(r, gh.id).includes('no2fa'));
  assert.ok(!kinds(r, gh2.id).includes('no2fa'));
  assert.ok(kinds(r, gh.id).includes('duplicate'));
  assert.ok(kinds(r, paypal.id).includes('old')); // 200 days > 365 / 2 for money sites
});

test('2FA saved in an authenticator account counts', () => {
  const gh = login({ url: 'https://github.com' });
  const r = buildReport({ items: [gh], twoFaIds: new Set([gh.id]), now: NOW });
  assert.ok(!kinds(r, gh.id).includes('no2fa'));
});

test('ignored risks stay visible but no longer lower the score', () => {
  const a = login({ url: 'https://a.com', password: 'abc' });
  const scored = buildReport({ items: [a], now: NOW });
  const ignored = buildReport({ items: [{ ...a, healthIgnore: ['weak'] }], now: NOW });
  assert.ok(scored.score < 100);
  assert.equal(ignored.score, 100);
  assert.equal(ignored.items[0].risks[0].ignored, true);
  assert.equal(ignored.atRisk, 0);
});

test('score: more and worse risks give a lower score', () => {
  const ok = Array.from({ length: 8 }, (_, i) => login({ url: `https://s${i}.com` }));
  const weak = login({ url: 'https://w.com', password: 'abc' });
  const leaked = login({ url: 'https://l.com' });
  const one = buildReport({ items: [...ok, weak], now: NOW }).score;
  const two = buildReport({ items: [...ok, weak, leaked], leakCounts: new Map([[leaked.id, 5]]), now: NOW }).score;
  assert.ok(one > two);
  assert.ok(two >= 0 && one <= 100);
});

test('helpers', () => {
  assert.equal(similarKey('Summer2023!'), 'summer');
  assert.equal(similarKey('a1'), null);
  assert.equal(isInsecureUrl('http://192.168.1.1/admin'), false);
  assert.equal(isInsecureUrl('http://bank.com'), true);
  assert.equal(isInsecureUrl('https://bank.com'), false);
  assert.equal(gradeOf(95), 'A');
  assert.equal(gradeOf(10), 'F');
  assert.equal(changePasswordUrl('http://www.site.com/login'), 'https://www.site.com/.well-known/change-password');
  assert.equal(changePasswordUrl(''), null);
});

test('history keeps one score per day and reports the trend', () => {
  let h = pushHistory([], 50, Date.parse('2026-11-27T10:00:00Z'));
  h = pushHistory(h, 60, Date.parse('2026-11-28T10:00:00Z'));
  h = pushHistory(h, 70, Date.parse('2026-11-28T18:00:00Z'));
  assert.equal(h.length, 2);
  assert.equal(trendOf(h), 20);
  assert.equal(trendOf([h[0]]), null);
});

test('checkHashes sends only prefixes and maps counts to full hashes', async () => {
  const hash = await sha1Hex('password');
  const urls = [];
  const r = await checkHashes([hash, hash, 'not-a-hash'], async (url) => {
    urls.push(url);
    return { ok: true, text: async () => `${hash.slice(5)}:42\nFFFF:0` };
  });
  assert.equal(urls.length, 1);
  assert.ok(urls[0].endsWith(hash.slice(0, 5)));
  assert.equal(r.get(hash), 42);
});

test('cleanEntry keeps healthIgnore through an edit that does not send it', () => {
  const first = cleanEntry({ type: 'login', url: 'https://a.com', password: 'x', healthIgnore: ['weak', 'bad kind!'] });
  assert.deepEqual(first.healthIgnore, ['weak']);
  const edited = cleanEntry({ type: 'login', url: 'https://a.com', password: 'y' }, first);
  assert.deepEqual(edited.healthIgnore, ['weak']);
  const cleared = cleanEntry({ ...edited, healthIgnore: [] }, edited);
  assert.equal(cleared.healthIgnore, undefined);
});
