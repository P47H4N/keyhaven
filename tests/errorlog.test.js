import test from 'node:test';
import assert from 'node:assert/strict';
import {
  scrub, isUnexpected, toEntry, logError, readErrorLog, clearErrorLog, formatErrorLog, ERROR_LOG_MAX,
} from '../lib/errorlog.js';

const memStore = () => {
  let list = [];
  return { get: async () => [...list], set: async (l) => { list = l; } };
};

test('scrub removes URLs, e-mails, tokens and long numbers', () => {
  const out = scrub('fetch https://bank.example.com/login?u=rakib failed for rakib@example.com key=AbCdEfGhIjKlMnOpQrStUvWxYz0123 card 4111111111111111');
  assert.ok(!out.includes('bank.example.com'));
  assert.ok(!out.includes('rakib@example.com'));
  assert.ok(!out.includes('AbCdEfGhIjKlMnOpQrStUvWxYz0123'));
  assert.ok(!out.includes('4111111111111111'));
  assert.match(out, /<url>.*<email>.*<redacted>.*<number>/);
  assert.equal(scrub('ab '.repeat(500)).length, 300);
});

test('expected error codes are not logged', () => {
  assert.equal(isUnexpected({ code: 'WRONG_PASSWORD' }), false);
  assert.equal(isUnexpected('LOCKED'), false);
  assert.equal(isUnexpected({ code: 'NOT_FOUND' }), false);
  assert.equal(isUnexpected(new TypeError('x is undefined')), true);
  assert.equal(isUnexpected(new Error('Failed to fetch')), true);
});

test('toEntry keeps file:line frames but not extension URLs', () => {
  const err = new TypeError('boom');
  err.stack = 'TypeError: boom\n    at f (chrome-extension://abcdefghijklmnop/lib/vault.js:10:5)\n    at g (chrome-extension://abcdefghijklmnop/popup/popup.js:2:1)';
  const e = toEntry('popup', err, { now: 5, version: '0.8.0', ua: 'Chrome 130' });
  assert.equal(e.message, 'TypeError: boom');
  assert.ok(e.stack.includes('lib/vault.js:10:5'));
  assert.ok(!e.stack.includes('chrome-extension'));
  assert.equal(e.at, 5);
});

test('logError keeps only the newest entries and reads ErrorEvent / rejection shapes', async () => {
  const store = memStore();
  for (let i = 0; i < ERROR_LOG_MAX + 5; i++) logError('sw', new Error(`e${i}`), store);
  await logError('sw', { reason: new Error('rejected') }, store);
  await logError('sw', { code: 'LOCKED' }, store); // expected: skipped
  const list = await readErrorLog(store);
  assert.equal(list.length, ERROR_LOG_MAX);
  assert.equal(list.at(-1).message, 'Error: rejected');
  assert.match(formatErrorLog(list.slice(-1)), /sw {2}Error: rejected/);
  await clearErrorLog(store);
  assert.deepEqual(await readErrorLog(store), []);
});

import { shouldShowWhatsNew, notesFor, releasesFor, compareVersions } from '../lib/whatsnew.js';

test("What's new shows only for a new minor version that has notes", () => {
  assert.equal(shouldShowWhatsNew('0.7.0', '0.8.0'), true);
  assert.equal(shouldShowWhatsNew('0.8.0', '0.8.1'), false);
  assert.equal(shouldShowWhatsNew('0.8.0', '0.9.0'), true);
  assert.equal(shouldShowWhatsNew('0.9.0', '1.0.0'), false); // no notes yet
  assert.equal(shouldShowWhatsNew(undefined, '0.8.0'), false);
  assert.ok(notesFor('0.8.3', 'en').length > 0);
  assert.equal(notesFor('9.9.0'), null);
});

test("What's new lists every release since the previous version, newest first", () => {
  assert.ok(compareVersions('0.10.0', '0.9.0') > 0);
  assert.equal(compareVersions('0.8', '0.8.0'), 0);
  assert.equal(shouldShowWhatsNew('0.9.0', '0.10.0'), true);

  const skipped = releasesFor('0.10.0', '0.8.0', 'en');
  assert.deepEqual(skipped.fresh.map((r) => r.version), ['0.10', '0.9']);
  assert.deepEqual(skipped.older.map((r) => r.version), ['0.8']);
  assert.ok(skipped.fresh[0].notes.length > 0 && skipped.fresh[0].date);

  const byHand = releasesFor('0.10.2', null);
  assert.deepEqual(byHand.fresh.map((r) => r.version), ['0.10']);
  assert.deepEqual(byHand.older.map((r) => r.version), ['0.9', '0.8']);

  // Never shows notes newer than the installed version.
  assert.deepEqual(releasesFor('0.9.0', '0.8.0').fresh.map((r) => r.version), ['0.9']);
  // Unknown version: nothing fresh (the page falls back to a generic line).
  assert.deepEqual(releasesFor('2.0.0', '0.10.0').fresh, []);
});
