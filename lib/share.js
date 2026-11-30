// Share one item with someone: it is encrypted with a fresh 6-word passphrase and
// travels as text ("svshare1:…"), a .svshare file or a QR code. Send the passphrase by a
// different route (a phone call, a different chat). No server is involved.
// Pure logic, no chrome.* calls, unit-testable.

import { PBKDF2_ITERATIONS, randomBytes, toB64, fromB64, deriveKek, encryptJson, decryptJson } from './crypto.js';
import { WORDS } from './wordlist.js';
import { FIELD_TYPES } from './itemtypes.js';

export const SHARE_PREFIX = 'svshare1:';
export const PASSPHRASE_WORDS = 6; // 48 random bits, slowed by PBKDF2

// Only what the receiver needs. History, passkeys (private keys), ids, family and
// security-check state stay behind.
const KEEP = {
  common: ['type', 'title', 'note', 'tags', 'fields'],
  login: ['url', 'urls', 'username', 'password', 'totp', 'matchSubdomains'],
  note: [],
  card: ['cardholder', 'number', 'expMonth', 'expYear', 'cvv', 'brand'],
  identity: ['fullName', 'email', 'phone', 'company', 'address1', 'address2', 'city', 'state', 'postcode', 'country', 'nid', 'passport', 'passportExpiry', 'birthDate'],
  otp: ['issuer', 'account', 'secret', 'kind', 'algorithm', 'digits', 'period', 'counter', 'domains', 'recoveryCodes'],
  // SSH key, API key, Wi-Fi, licence, wallet, bank: all of their fields. Attachments stay behind (size).
  ...Object.fromEntries(Object.entries(FIELD_TYPES).map(([k, v]) => [k, v.fields.map((f) => f.key)])),
};

export function shareableEntry(entry) {
  const type = KEEP[entry?.type] ? entry.type : 'login';
  const out = {};
  for (const k of [...KEEP.common, ...KEEP[type]]) if (entry[k] !== undefined && entry[k] !== '') out[k] = entry[k];
  out.type = type;
  return out;
}

export function newPassphrase() {
  const b = randomBytes(PASSPHRASE_WORDS);
  return Array.from(b, (x) => WORDS[x]).join('-');
}

const normPass = (p) => String(p ?? '').toLowerCase().trim().split(/[\s,.-]+/).filter(Boolean).join('-');
const b64url = (s) => s.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = (s) => {
  const t = s.replace(/-/g, '+').replace(/_/g, '/');
  return t + '='.repeat((4 - (t.length % 4)) % 4);
};

/**
 * @param {object} entry   the full entry (inside the service worker)
 * @param {string} passphrase
 * @param {{ from?: string, expiresAt?: number, iterations?: number, now?: number }} opts
 * @returns {Promise<string>} "svshare1:<base64url JSON>"
 */
export async function packShare(entry, passphrase, { from = '', expiresAt = 0, iterations = PBKDF2_ITERATIONS, now = Date.now() } = {}) {
  const salt = randomBytes(16);
  const key = await deriveKek(normPass(passphrase), salt, iterations);
  const box = await encryptJson(key, { entry: shareableEntry(entry), from: String(from).slice(0, 80), sharedAt: now, expiresAt: Number(expiresAt) || 0 });
  const outer = { v: 1, kdf: { name: 'PBKDF2-SHA256', iterations, salt: toB64(salt) }, box };
  return SHARE_PREFIX + b64url(btoa(JSON.stringify(outer)));
}

/** Pull "svshare1:…" out of pasted text or a .svshare file. Throws ITEM_SHARE_FORMAT. */
export function parseShareText(text) {
  const m = /svshare1:([A-Za-z0-9_-]+)/.exec(String(text ?? ''));
  if (!m) throw new Error('ITEM_SHARE_FORMAT');
  let outer;
  try { outer = JSON.parse(atob(unb64url(m[1]))); } catch { throw new Error('ITEM_SHARE_FORMAT'); }
  const it = Number(outer?.kdf?.iterations);
  if (outer?.v !== 1 || !outer.box?.iv || !outer.box?.ct || !outer.kdf?.salt || !(it >= 1000 && it <= 10_000_000)) throw new Error('ITEM_SHARE_FORMAT');
  return outer;
}

/**
 * Open a shared item. Throws ITEM_SHARE_FORMAT, WRONG_PASSPHRASE or ITEM_SHARE_EXPIRED.
 * The expiry is a polite limit kept by SecureVault, not a cryptographic one: anyone who
 * already has the text and passphrase can still decrypt it with other software.
 */
export async function openShare(text, passphrase, now = Date.now()) {
  const outer = parseShareText(text);
  const key = await deriveKek(normPass(passphrase), fromB64(outer.kdf.salt), Number(outer.kdf.iterations));
  let inner;
  try { inner = await decryptJson(key, outer.box); } catch { throw new Error('WRONG_PASSPHRASE'); }
  if (inner.expiresAt && now > inner.expiresAt) throw new Error('ITEM_SHARE_EXPIRED');
  return { entry: shareableEntry(inner.entry || {}), from: inner.from || '', sharedAt: inner.sharedAt || 0, expiresAt: inner.expiresAt || 0 };
}
