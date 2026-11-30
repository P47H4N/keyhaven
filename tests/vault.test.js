import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createVault, unlockWithPassword, unlockWithRecovery, setMasterPassword,
  readEntries, writeEntries, cleanEntry,
} from '../lib/vault.js';
import { importDataKey } from '../lib/crypto.js';
import { WORDS, wordsToBytes } from '../lib/wordlist.js';

// Low iteration counts keep the tests fast; the format and logic are the same.
const FAST = { iterations: 1000, recoveryIterations: 1000 };
const PW = 'correct-horse-battery-7';

test('wordlist has 256 unique lowercase words', () => {
  assert.equal(WORDS.length, 256);
  assert.equal(new Set(WORDS).size, 256);
  assert.ok(WORDS.every((w) => /^[a-z]+$/.test(w)));
});

test('create, store entries, unlock and read them back', async () => {
  const { record, dataKeyRaw, recoveryWords } = await createVault(PW, FAST);
  assert.equal(recoveryWords.length, 24);
  const key = await importDataKey(dataKeyRaw);
  const entry = cleanEntry({ title: 'PayPal', url: 'https://www.paypal.com', username: 'me@x.com', password: 's3cret!' });
  const rec2 = await writeEntries(record, key, [entry]);

  // Storage never contains the plain-text password.
  assert.ok(!JSON.stringify(rec2).includes('s3cret!'));
  assert.ok(!JSON.stringify(rec2).includes('me@x.com'));

  const raw = await unlockWithPassword(rec2, PW);
  const entries = await readEntries(rec2, await importDataKey(raw));
  assert.equal(entries[0].password, 's3cret!');
});

test('wrong master password is rejected', async () => {
  const { record } = await createVault(PW, FAST);
  await assert.rejects(unlockWithPassword(record, 'wrong-password-123'), { message: 'WRONG_PASSWORD' });
});

test('short master password is refused', async () => {
  await assert.rejects(createVault('short', FAST), { message: 'PASSWORD_TOO_SHORT' });
});

test('recovery words unlock the vault and allow a new master password', async () => {
  const { record, dataKeyRaw, recoveryWords } = await createVault(PW, FAST);
  const key = await importDataKey(dataKeyRaw);
  const rec = await writeEntries(record, key, [cleanEntry({ url: 'a.com', password: 'p' })]);

  const raw = await unlockWithRecovery(rec, recoveryWords.join(' ').toUpperCase());
  const updated = await setMasterPassword(rec, raw, 'brand-new-password-9', FAST);
  await assert.rejects(unlockWithPassword(updated, PW), { message: 'WRONG_PASSWORD' });
  const raw2 = await unlockWithPassword(updated, 'brand-new-password-9');
  assert.equal((await readEntries(updated, await importDataKey(raw2)))[0].url, 'a.com');
});

test('bad recovery input is rejected', async () => {
  const { record, recoveryWords } = await createVault(PW, FAST);
  assert.throws(() => wordsToBytes('only three words'), { message: 'RECOVERY_FORMAT' });
  const wrong = [...recoveryWords];
  wrong[0] = wrong[0] === 'acid' ? 'acorn' : 'acid';
  await assert.rejects(unlockWithRecovery(record, wrong.join(' ')), { message: 'WRONG_RECOVERY' });
});

test('every encryption uses a fresh IV', async () => {
  const { record, dataKeyRaw } = await createVault(PW, FAST);
  const key = await importDataKey(dataKeyRaw);
  const a = await writeEntries(record, key, []);
  const b = await writeEntries(record, key, []);
  assert.notEqual(a.data.iv, b.data.iv);
});

test('cleanEntry requires a site and a password', () => {
  assert.throws(() => cleanEntry({ password: 'x' }), { message: 'ENTRY_NEEDS_SITE' });
  assert.throws(() => cleanEntry({ url: 'a.com' }), { message: 'ENTRY_NEEDS_PASSWORD' });
});
