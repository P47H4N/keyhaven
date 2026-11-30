import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VAULT_VERSION, checkVersion, migrateRecord, needsRewrap } from '../lib/migrate.js';
import { createVault, unlockWithPassword, setMasterPassword } from '../lib/vault.js';
import { ARGON2_DEFAULT } from '../lib/crypto.js';

const FAST = { iterations: 1000, recoveryIterations: 1000 };
const PW = 'correct-horse-battery-7';

test('new vaults use the current format version', async () => {
  const { record } = await createVault(PW, FAST);
  assert.equal(record.version, VAULT_VERSION);
  assert.equal(migrateRecord(record), record); // nothing to do: same object
});

test('a v1 vault (v0.1–v0.4) is upgraded and still opens with the same password', async () => {
  const { record } = await createVault(PW, FAST);
  const v1 = { ...record, version: 1 };
  const up = migrateRecord(v1);
  assert.equal(up.version, VAULT_VERSION);
  assert.equal(up.data, v1.data);
  await unlockWithPassword(up, PW);
});

test('a record without a version counts as v1', () => {
  const { version, ...rest } = { version: 1, password: {}, data: {} };
  assert.equal(checkVersion(rest), 1);
});

test('a vault from a newer SecureVault is refused, never rewritten', () => {
  assert.throws(() => checkVersion({ version: VAULT_VERSION + 1 }), /VAULT_TOO_NEW/);
  assert.throws(() => migrateRecord({ version: VAULT_VERSION + 1 }), /VAULT_TOO_NEW/);
});

test('weak key wrapping is detected and fixed by wrapping again', async () => {
  const { record, dataKeyRaw } = await createVault(PW, FAST);
  assert.equal(needsRewrap(record), true);
  const raw = await unlockWithPassword(record, PW);
  assert.deepEqual([...raw], [...dataKeyRaw]);
  const strong = await setMasterPassword(record, raw, PW);
  assert.equal(strong.password.kdf.name, 'Argon2id');
  assert.equal(strong.password.kdf.m, ARGON2_DEFAULT.m);
  assert.equal(strong.password.wrapped.aad, true);
  assert.equal(needsRewrap(strong), false);
  await unlockWithPassword(strong, PW);
});
