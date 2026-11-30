// v0.8 hardening: Argon2id master password, AAD-bound ciphertexts, KDF parameter bounds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createVault, unlockWithPassword, unlockWithRecovery, setMasterPassword, readData, writeEntries, AAD,
} from '../lib/vault.js';
import { needsRewrap, VAULT_VERSION } from '../lib/migrate.js';
import {
  randomBytes, toB64, importDataKey, encryptJson, decryptJson, deriveKek, encryptBytes, kekFromKdf, checkKdf,
} from '../lib/crypto.js';
import { bytesToWords, RECOVERY_WORD_COUNT } from '../lib/wordlist.js';

const PW = 'correct-horse-battery-7';

/** A vault exactly as v0.7 stored it: version 3, PBKDF2 and no AAD anywhere. */
async function legacyV3Vault() {
  const dataKeyRaw = randomBytes(32);
  const recoveryBytes = randomBytes(RECOVERY_WORD_COUNT);
  const wrap = async (secret, iterations) => {
    const salt = randomBytes(16);
    const kek = await deriveKek(secret, salt, iterations);
    return { kdf: { name: 'PBKDF2-SHA256', iterations, salt: toB64(salt) }, wrapped: await encryptBytes(kek, dataKeyRaw) };
  };
  const entry = { id: 'a1', type: 'note', title: 'old', note: 'kept' };
  const record = {
    version: 3,
    createdAt: Date.now(),
    password: await wrap(PW, 1000),
    recovery: await wrap(recoveryBytes, 1000),
    data: await encryptJson(await importDataKey(dataKeyRaw), { entries: [entry] }),
  };
  return { record, dataKeyRaw, recoveryWords: bytesToWords(recoveryBytes) };
}

test('new vaults wrap the master password with Argon2id and AAD', async () => {
  const { record, dataKeyRaw } = await createVault(PW);
  assert.equal(record.version, VAULT_VERSION);
  assert.deepEqual({ ...record.password.kdf, salt: 'x' }, { name: 'Argon2id', m: 65536, t: 3, p: 4, salt: 'x' });
  assert.equal(record.password.wrapped.aad, true);
  assert.equal(record.data.aad, true);
  assert.equal(needsRewrap(record), false);
  assert.deepEqual([...(await unlockWithPassword(record, PW))], [...dataKeyRaw]);
  await assert.rejects(unlockWithPassword(record, `${PW}x`), /WRONG_PASSWORD/);
});

test('a v0.7 vault (PBKDF2, no AAD) still opens and is upgraded on unlock', async () => {
  const { record, dataKeyRaw, recoveryWords } = await legacyV3Vault();
  assert.equal(needsRewrap(record), true);
  const raw = await unlockWithPassword(record, PW);
  const key = await importDataKey(raw);
  assert.equal((await readData(record, key)).entries[0].note, 'kept');

  const up = await setMasterPassword(record, raw, PW);
  assert.equal(up.version, VAULT_VERSION);
  assert.equal(up.password.kdf.name, 'Argon2id');
  assert.equal(needsRewrap(up), false);
  const written = await writeEntries(up, key, (await readData(up, key)).entries);
  assert.equal(written.data.aad, true);
  assert.equal((await readData(written, key)).entries[0].note, 'kept');
  // The old recovery wrapping keeps working.
  assert.deepEqual([...(await unlockWithRecovery(written, recoveryWords))], [...dataKeyRaw]);
});

test('AAD: a box made for one purpose cannot stand in for another', async () => {
  const key = await importDataKey(randomBytes(32));
  const trash = await encryptJson(key, [{ id: 'x' }], AAD.trash);
  await assert.rejects(decryptJson(key, trash, AAD.data));
  assert.deepEqual(await decryptJson(key, trash, AAD.trash), [{ id: 'x' }]);
  // Stripping the flag to fall back to "no AAD" breaks the tag.
  const { aad, ...stripped } = trash;
  await assert.rejects(decryptJson(key, stripped, AAD.trash));
  // A box with AAD can't be opened without saying what it is.
  await assert.rejects(decryptJson(key, trash), /AAD_MISSING/);
});

test('AAD: the recovery box cannot replace the password box', async () => {
  const { record } = await createVault(PW, { iterations: 1000, recoveryIterations: 1000 });
  const swapped = { ...record, password: record.recovery };
  await assert.rejects(unlockWithPassword(swapped, PW), /WRONG_PASSWORD/);
});

test('KDF parameters out of range are refused before any work is done', async () => {
  const salt = toB64(randomBytes(16));
  for (const bad of [
    { name: 'PBKDF2-SHA256', iterations: 1, salt },
    { name: 'PBKDF2-SHA256', iterations: 1e12, salt },
    { name: 'PBKDF2-SHA256', iterations: '600000', salt },
    { name: 'Argon2id', m: 64 * 1024 * 1024, t: 3, p: 4, salt },
    { name: 'Argon2id', m: 65536, t: 0, p: 4, salt },
    { name: 'scrypt', N: 1, salt },
    { name: 'Argon2id', m: 65536, t: 3, p: 4 },
  ]) {
    assert.throws(() => checkKdf(bad), /KDF_PARAMS/, JSON.stringify(bad));
    await assert.rejects(kekFromKdf(PW, bad), /KDF_PARAMS/);
  }
  const { record } = await createVault(PW, { iterations: 1000, recoveryIterations: 1000 });
  const tampered = { ...record, password: { ...record.password, kdf: { ...record.password.kdf, iterations: 1e12 } } };
  await assert.rejects(unlockWithPassword(tampered, PW), /KDF_PARAMS/);
});
