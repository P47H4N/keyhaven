// Vault format and operations. Pure logic: no chrome.* calls, so it is unit-testable.
//
// A random 256-bit data key encrypts the entries. That data key is stored twice,
// wrapped (encrypted) once by a key derived from the master password and once by a
// key derived from the recovery words. Storage only ever holds ciphertext.

import {
  RECOVERY_ITERATIONS, ARGON2_DEFAULT, randomBytes, toB64,
  newKdf, kekFromKdf, importDataKey, encryptBytes, decryptBytes, encryptJson, decryptJson,
} from './crypto.js';
import { bytesToWords, wordsToBytes, RECOVERY_WORD_COUNT } from './wordlist.js';
import { normalizeOtp } from './otp.js';
import { mergePasskeys } from './passkey.js';
import { VAULT_VERSION, migrateRecord } from './migrate.js';
import { FIELD_TYPES, FIELD_TYPE_NAMES, cleanFields, cleanRecoveryCodes, defaultTitle } from './itemtypes.js';
import { mergeAttachments } from './attachments.js';

export const MIN_MASTER_LENGTH = 12;

// AAD purposes (lib/crypto.js): a box made for one of these cannot stand in for another.
export const AAD = Object.freeze({
  data: 'vault-data', password: 'wrap-password', recovery: 'wrap-recovery', emergency: 'wrap-emergency',
  trash: 'trash', breach: 'breach-cache',
});

/**
 * Wrap the data key with a key derived from `secret`.
 * `kdf`: an Argon2id spec ({ name: 'Argon2id', m, t, p }) or a number = PBKDF2 iterations.
 */
export async function wrapWithPassword(dataKeyRaw, secret, kdf, purpose) {
  const params = newKdf(kdf);
  const kek = await kekFromKdf(secret, params);
  return { kdf: params, wrapped: await encryptBytes(kek, dataKeyRaw, purpose) };
}

export async function unwrap(secret, kdf, wrapped, errorCode, purpose) {
  const kek = await kekFromKdf(secret, kdf); // throws KDF_PARAMS for an out-of-range file
  try {
    return await decryptBytes(kek, wrapped, purpose);
  } catch {
    throw new Error(errorCode); // AES-GCM auth failure = wrong secret
  }
}

/**
 * New vault. The master password uses Argon2id. Passing `iterations` instead picks
 * PBKDF2-SHA256 with that count (tests use a low one for speed).
 * @param {string} masterPassword
 * @param {{ iterations?: number, kdf?: any, recoveryIterations?: number }} [opts]
 */
export async function createVault(masterPassword, { iterations, kdf = iterations ?? ARGON2_DEFAULT, recoveryIterations = RECOVERY_ITERATIONS } = {}) {
  if (typeof masterPassword !== 'string' || masterPassword.length < MIN_MASTER_LENGTH) throw new Error('PASSWORD_TOO_SHORT');
  const dataKeyRaw = randomBytes(32);
  const recoveryBytes = randomBytes(RECOVERY_WORD_COUNT);
  const dataKey = await importDataKey(dataKeyRaw);
  const record = {
    version: VAULT_VERSION,
    createdAt: Date.now(),
    password: await wrapWithPassword(dataKeyRaw, masterPassword, kdf, AAD.password),
    recovery: await wrapWithPassword(dataKeyRaw, recoveryBytes, recoveryIterations, AAD.recovery),
    data: await encryptJson(dataKey, { entries: [] }, AAD.data),
  };
  return { record, dataKeyRaw, recoveryWords: bytesToWords(recoveryBytes) };
}

export function unlockWithPassword(record, password) {
  return unwrap(password, record.password.kdf, record.password.wrapped, 'WRONG_PASSWORD', AAD.password);
}

export function unlockWithRecovery(record, wordsInput) {
  const bytes = wordsToBytes(wordsInput);
  return unwrap(bytes, record.recovery.kdf, record.recovery.wrapped, 'WRONG_RECOVERY', AAD.recovery);
}

/**
 * Returns a new record whose master password is `newPassword` (Argon2id). Recovery key stays the same.
 * @param {any} record
 * @param {Uint8Array} dataKeyRaw
 * @param {string} newPassword
 * @param {{ iterations?: number, kdf?: any }} [opts]
 */
export async function setMasterPassword(record, dataKeyRaw, newPassword, { iterations, kdf = iterations ?? ARGON2_DEFAULT } = {}) {
  if (typeof newPassword !== 'string' || newPassword.length < MIN_MASTER_LENGTH) throw new Error('PASSWORD_TOO_SHORT');
  // migrateRecord: the new wrapping needs the current format, so older SecureVaults refuse it.
  return { ...migrateRecord(record), password: await wrapWithPassword(dataKeyRaw, newPassword, kdf, AAD.password), keysUpdatedAt: Date.now() };
}

export async function readEntries(record, dataKey) {
  return (await readData(record, dataKey)).entries;
}

/**
 * { entries, deleted, meta } — deleted holds tombstones used by sync; meta holds the
 * family-vault identity and family keys (lib/family.js), encrypted like everything else.
 */
export async function readData(record, dataKey) {
  const d = await decryptJson(dataKey, record.data, AAD.data);
  return { entries: d.entries || [], deleted: d.deleted || [], meta: d.meta || {} };
}

export async function writeEntries(record, dataKey, entries, deleted = [], meta = {}) {
  const data = { entries, deleted };
  if (meta && Object.keys(meta).length) data.meta = meta;
  return { ...migrateRecord(record), data: await encryptJson(dataKey, data, AAD.data) };
}

export function newId() {
  return toB64(randomBytes(12)).replace(/[+/=]/g, (c) => ({ '+': '-', '/': '_', '=': '' }[c]));
}

export const ENTRY_TYPES = ['login', 'note', 'card', 'identity', 'otp', ...FIELD_TYPE_NAMES];
export const HISTORY_MAX = 20;

const CARD_FIELDS = { cardholder: 200, number: 40, expMonth: 2, expYear: 4, cvv: 8, brand: 30 };
const IDENTITY_FIELDS = {
  fullName: 200, email: 300, phone: 60, company: 200,
  address1: 300, address2: 300, city: 120, state: 120, postcode: 30, country: 120,
  nid: 30, passport: 30, passportExpiry: 10, birthDate: 10,
};

/**
 * Validate and normalise an entry coming from the UI, an import or a sync.
 * Types: login (default), note, card, identity, otp (an authenticator account), and the
 * field-only types in lib/itemtypes.js (ssh, apikey, wifi, license, wallet, bank).
 * Every type may have tags, custom fields and attachments (lib/attachments.js).
 * When a login's password changes, the old one goes to passwordHistory (newest first).
 */
export function cleanEntry(input, existing, { keepTimes = false } = {}) {
  const now = Date.now();
  const s = (v, max) => String(v ?? '').slice(0, max);
  const type = ENTRY_TYPES.includes(input.type) ? input.type : existing?.type || 'login';
  const entry = {
    id: existing?.id ?? (keepTimes && typeof input.id === 'string' && input.id ? input.id.slice(0, 40) : newId()),
    type,
    title: s(input.title, 200).trim(),
    note: s(input.note, 10000),
    tags: [...new Set((Array.isArray(input.tags) ? input.tags : String(input.tags ?? '').split(','))
      .map((t) => s(t, 40).trim()).filter(Boolean))].slice(0, 20),
    fields: (Array.isArray(input.fields) ? input.fields : [])
      .map((f) => ({ name: s(f?.name, 100).trim(), value: s(f?.value, 2000), hidden: f?.hidden === true }))
      .filter((f) => f.name || f.value).slice(0, 30),
    favorite: input.favorite === true,
    createdAt: (keepTimes && input.createdAt) || existing?.createdAt || now,
    updatedAt: (keepTimes && input.updatedAt) || now,
  };

  // Family vault (lib/family.js): kept on edits that leave it out, cleared with ''.
  const collectionId = s(input.collectionId !== undefined ? input.collectionId : existing?.collectionId, 40).trim();
  if (/^[0-9a-f]{16}$/.test(collectionId)) entry.collectionId = collectionId;

  // Small encrypted files: the UI sends the ids to keep plus new files; sync/backup send them whole.
  const attachments = mergeAttachments(input.attachments, existing?.attachments || [], { keepTimes });
  if (attachments.length) entry.attachments = attachments;

  if (type === 'login') {
    Object.assign(entry, {
      url: s(input.url, 2000).trim(),
      urls: (Array.isArray(input.urls) ? input.urls : String(input.urls ?? '').split(/\r?\n/))
        .map((u) => s(u, 2000).trim()).filter(Boolean).slice(0, 20),
      matchSubdomains: input.matchSubdomains === true,
      username: s(input.username, 500),
      password: s(input.password, 1000),
      totp: s(input.totp, 1000).trim(),
    });
    const prevHistory = Array.isArray(input.passwordHistory) && keepTimes ? input.passwordHistory : existing?.passwordHistory || [];
    let history = prevHistory.filter((h) => h && typeof h.password === 'string').map((h) => ({ password: s(h.password, 1000), changedAt: Number(h.changedAt) || now }));
    let pwChangedAt = (keepTimes && input.pwChangedAt) || existing?.pwChangedAt || existing?.createdAt || now;
    if (existing && existing.password && existing.password !== entry.password && !keepTimes) {
      history = [{ password: existing.password, changedAt: now }, ...history];
      pwChangedAt = now;
    }
    entry.passwordHistory = history.slice(0, HISTORY_MAX);
    entry.pwChangedAt = pwChangedAt;
    // Security-check risks the user marked as accepted (e.g. a test login). The editor
    // does not send this field, so an edit keeps the stored list.
    const ignore = Array.isArray(input.healthIgnore) ? input.healthIgnore : existing?.healthIgnore;
    const kept = [...new Set((Array.isArray(ignore) ? ignore : []).map((k) => s(k, 20)).filter((k) => /^[a-zA-Z0-9]+$/.test(k)))].slice(0, 12);
    if (kept.length) entry.healthIgnore = kept;
    // Passkeys: the UI sends only the ids of the ones to keep; new ones come complete
    // from the service worker, a backup or a sync. A login may hold only passkeys.
    const passkeys = mergePasskeys(input.passkeys, existing?.passkeys || []);
    if (passkeys.length) entry.passkeys = passkeys;
    if (!entry.url && !entry.title) throw new Error('ENTRY_NEEDS_SITE');
    if (!entry.password && !passkeys.length) throw new Error('ENTRY_NEEDS_PASSWORD');
  } else if (type === 'card') {
    for (const [k, max] of Object.entries(CARD_FIELDS)) entry[k] = s(input[k], max).trim();
    entry.number = entry.number.replace(/[^\d ]/g, '');
    if (!entry.number.replace(/\D/g, '')) throw new Error('ENTRY_NEEDS_CARD');
    if (!entry.title) entry.title = `${cardBrand(entry.number) || 'Card'} •••• ${entry.number.replace(/\D/g, '').slice(-4)}`;
  } else if (type === 'identity') {
    for (const [k, max] of Object.entries(IDENTITY_FIELDS)) entry[k] = s(input[k], max).trim();
    if (!entry.title) entry.title = entry.fullName;
    if (!entry.title) throw new Error('ENTRY_NEEDS_TITLE');
  } else if (type === 'otp') {
    // An edit may leave the secret out: the stored one is kept (the UI never receives it).
    const otp = normalizeOtp({
      ...input,
      secret: String(input.secret ?? '').trim() || existing?.secret,
      counter: input.counter ?? existing?.counter,
    });
    if (!otp) throw new Error('ENTRY_NEEDS_SECRET');
    const linked = s(input.linkedLoginId, 40).trim();
    Object.assign(entry, otp, {
      linkedLoginId: linked,
      domains: [...new Set((Array.isArray(input.domains) ? input.domains : String(input.domains ?? '').split(/[\s,]+/))
        .map((d) => s(d, 300).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, ''))
        .filter(Boolean))].slice(0, 20),
      order: input.order != null && input.order !== '' && Number.isFinite(Number(input.order)) ? Number(input.order) : existing?.order ?? now,
    });
    if (!entry.title) entry.title = otp.issuer || otp.account || 'Authenticator';
    // 2FA backup codes, with a "used" tick each. An edit that leaves them out keeps the stored ones.
    const codes = cleanRecoveryCodes(input.recoveryCodes !== undefined ? input.recoveryCodes : existing?.recoveryCodes || []);
    if (codes.length) entry.recoveryCodes = codes;
  } else if (FIELD_TYPES[type]) {
    Object.assign(entry, cleanFields(type, input, existing));
    if (!entry.title) entry.title = defaultTitle(type, entry);
  } else if (!entry.title) {
    throw new Error('ENTRY_NEEDS_TITLE');
  }
  return entry;
}

/** "Visa", "Mastercard", … from the card number's first digits. */
export function cardBrand(number) {
  const n = String(number || '').replace(/\D/g, '');
  if (/^4/.test(n)) return 'Visa';
  if (/^(5[1-5]|2[2-7])/.test(n)) return 'Mastercard';
  if (/^3[47]/.test(n)) return 'Amex';
  if (/^(6011|65|64[4-9])/.test(n)) return 'Discover';
  if (/^35/.test(n)) return 'JCB';
  if (/^62/.test(n)) return 'UnionPay';
  if (/^3(0[0-5]|[68])/.test(n)) return 'Diners';
  return '';
}

/** Removed entries are remembered (id + time) so a sync does not bring them back. */
export function tombstone(id, at = Date.now()) {
  return { id, deletedAt: at };
}
