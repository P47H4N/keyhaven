// Low-level crypto helpers. The Web Crypto API does everything except Argon2id, which
// comes from the audited hash-wasm build vendored in lib/vendor (MIT). No custom crypto.
// Works in the extension (service worker / pages) and in Node 20+ for tests.

import './vendor/hash-wasm-argon2.umd.min.js'; // sets globalThis.hashwasm.argon2id

const enc = new TextEncoder();
const dec = new TextDecoder();

export const PBKDF2_ITERATIONS = 600000;
// The recovery key already carries 192 bits of randomness, so it needs far
// fewer iterations than a human-chosen password.
export const RECOVERY_ITERATIONS = 100000;

// Argon2id for the master password: memory-hard, so GPU/ASIC guessing costs far more than
// with PBKDF2. 64 MiB, 3 passes, 4 lanes (the same defaults as Bitwarden; ~0.3 s here).
export const ARGON2_DEFAULT = Object.freeze({ name: 'Argon2id', m: 65536, t: 3, p: 4 });

// Sane bounds for KDF parameters read from storage, a backup or a sync file. A tampered
// value cannot make a wrong secret work (AES-GCM would fail), but it could freeze or crash
// the browser (10^12 iterations, 64 GiB of memory) or hide a broken file: refuse it.
const KDF_BOUNDS = {
  'PBKDF2-SHA256': (k) => inRange(k.iterations, 1000, 10_000_000),
  Argon2id: (k) => inRange(k.m, 8192, 1_048_576) && inRange(k.t, 1, 20) && inRange(k.p, 1, 16),
};
const inRange = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;

/** Throws KDF_PARAMS unless kdf is a known algorithm with sane parameters. */
export function checkKdf(kdf) {
  const ok = kdf && typeof kdf.salt === 'string' && Object.hasOwn(KDF_BOUNDS, kdf.name) && KDF_BOUNDS[kdf.name](kdf);
  if (!ok) throw new Error('KDF_PARAMS');
  return kdf;
}

/**
 * A new stored KDF description with a fresh salt. `spec` is an Argon2id spec
 * ({ name: 'Argon2id', m, t, p }) or a number = PBKDF2-SHA256 iterations.
 */
export function newKdf(spec) {
  const salt = toB64(randomBytes(16));
  const kdf = typeof spec === 'number'
    ? { name: 'PBKDF2-SHA256', iterations: spec, salt }
    : { name: 'Argon2id', m: spec.m, t: spec.t, p: spec.p, salt };
  return checkKdf(kdf);
}

/** The AES-256-GCM key-encryption key for a stored KDF description. */
export async function kekFromKdf(secret, kdf) {
  checkKdf(kdf);
  const salt = fromB64(kdf.salt);
  if (kdf.name === 'PBKDF2-SHA256') return deriveKek(secret, salt, kdf.iterations);
  const material = typeof secret === 'string' ? enc.encode(secret.normalize('NFC')) : secret;
  const raw = await globalThis.hashwasm.argon2id({
    password: material, salt, iterations: kdf.t, memorySize: kdf.m, parallelism: kdf.p,
    hashLength: 32, outputType: 'binary',
  });
  try {
    return await crypto.subtle.importKey('raw', /** @type {Uint8Array<ArrayBuffer>} */ (raw), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  } finally {
    raw.fill(0);
  }
}

export function randomBytes(n) {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return b;
}

export function toB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

export function fromB64(str) {
  const s = atob(str);
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
  return b;
}

/** Derive a key-encryption key from a password (string) or raw secret bytes. */
export async function deriveKek(secret, salt, iterations) {
  const material = typeof secret === 'string' ? enc.encode(secret.normalize('NFC')) : secret;
  const base = await crypto.subtle.importKey('raw', material, 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/** Import the 256-bit data key as a non-extractable AES-GCM key. */
export function importDataKey(raw) {
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

// Associated data (AAD): each ciphertext is bound to what it is ("vault-data", "trash",
// "wrap-password", …). The tag check fails if a box made for one purpose is put in the
// place of another, even under the same key. Boxes carry `aad: true`; older boxes without
// it still open (removing the flag from a new box does not help: its tag then fails).
const AAD_PREFIX = 'SecureVault/aad/v1/';
const gcm = (iv, purpose) => (purpose
  ? { name: 'AES-GCM', iv, additionalData: enc.encode(AAD_PREFIX + purpose) }
  : { name: 'AES-GCM', iv });

/** AES-256-GCM with a fresh 12-byte IV on every call, bound to `purpose` when given. */
export async function encryptBytes(key, bytes, purpose) {
  const iv = randomBytes(12);
  const ct = new Uint8Array(await crypto.subtle.encrypt(gcm(iv, purpose), key, bytes));
  return purpose ? { iv: toB64(iv), ct: toB64(ct), aad: true } : { iv: toB64(iv), ct: toB64(ct) };
}

export async function decryptBytes(key, box, purpose) {
  if (box.aad === true && !purpose) throw new Error('AAD_MISSING');
  const pt = await crypto.subtle.decrypt(gcm(fromB64(box.iv), box.aad === true ? purpose : undefined), key, fromB64(box.ct));
  return new Uint8Array(pt);
}

export async function encryptJson(key, value, purpose) {
  return encryptBytes(key, enc.encode(JSON.stringify(value)), purpose);
}

export async function decryptJson(key, box, purpose) {
  return JSON.parse(dec.decode(await decryptBytes(key, box, purpose)));
}
