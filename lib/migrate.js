// Vault format versions. Pure logic, no chrome.* calls, unit-testable.
//
// record.version says which format a stored vault (or a backup / sync file) uses.
//   1 — the first format (v0.1–v0.4).
//   2 — v0.5: same layout; marks vaults that may have their own trash list and whose
//       key-wrapping iterations get raised automatically on unlock.
//   3 — v0.7: the encrypted data may hold `meta` (family identity and keys) and the record
//       may hold `emergency` (emergency access). Older versions would drop them, so they
//       must refuse a v3 vault (v0.5 does) instead of rewriting it.
//   4 — v0.8: the master password may use Argon2id, and encrypted boxes may carry AAD
//       (`aad: true`). v0.7 cannot open either, and it refuses a v4 vault.
// Rules: a vault newer than this code understands is never opened or rewritten (an older
// extension must not damage it); older vaults are upgraded step by step on unlock.

import { ARGON2_DEFAULT } from './crypto.js';

export const VAULT_VERSION = 4;

const STEPS = {
  // 1 → 2: nothing to rewrite; the trash lives outside the record.
  1: (record) => ({ ...record, version: 2 }),
  // 2 → 3: nothing to rewrite; new fields appear when they are first used.
  2: (record) => ({ ...record, version: 3 }),
  // 3 → 4: nothing to rewrite; Argon2id and AAD appear on the next write / unlock.
  3: (record) => ({ ...record, version: 4 }),
};

/** Throws VAULT_TOO_NEW for a vault made by a newer SecureVault. */
export function checkVersion(record) {
  const v = Number(record?.version) || 1;
  if (v > VAULT_VERSION) throw new Error('VAULT_TOO_NEW');
  return v;
}

/** The record upgraded to VAULT_VERSION. Returns the same object when nothing changes. */
export function migrateRecord(record) {
  let v = checkVersion(record);
  let out = record;
  while (v < VAULT_VERSION) {
    const step = STEPS[v];
    if (!step) throw new Error('VAULT_FORMAT');
    out = step(out);
    v = Number(out.version);
  }
  return out;
}

/**
 * True when the master-password key wrapping is weaker than today's default: PBKDF2
 * (any count), Argon2id with less memory / fewer passes, or a box without AAD.
 */
export function needsRewrap(record, target = ARGON2_DEFAULT) {
  const pw = record?.password;
  const kdf = pw?.kdf;
  if (!kdf) return false;
  if (pw.wrapped?.aad !== true) return true;
  if (kdf.name !== 'Argon2id') return true;
  return Number(kdf.m) < target.m || Number(kdf.t) < target.t;
}
