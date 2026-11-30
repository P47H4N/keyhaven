// Emergency access: K of N trusted people can together open the vault.
//
// A fresh random 256-bit secret wraps the vault's data key (beside the master-password and
// recovery-key wrappings, in record.emergency). The secret itself is never stored: it is
// split with Shamir's scheme (lib/shamir.js) into N printed codes. Any K codes plus the
// vault (this computer, a backup or a sync file) open it; fewer codes reveal nothing.
// Pure logic, no chrome.* calls, unit-testable.

import { split, combine } from './shamir.js';
import { randomBytes } from './crypto.js';
import { base32Encode } from './otp.js';
import { base32Decode } from './totp.js';
import { wrapWithPassword, unwrap, AAD } from './vault.js';

// The secret already has 256 random bits; the iterations only follow the stored format.
export const EMERGENCY_ITERATIONS = 10000;
const CODE_VERSION = 1;
const SECRET_BYTES = 32;

/** CRC-16/CCITT, to catch typing mistakes in a code. */
export function crc16(bytes) {
  let c = 0xffff;
  for (const b of bytes) {
    c ^= b << 8;
    for (let i = 0; i < 8; i++) c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xffff : (c << 1) & 0xffff;
  }
  return c;
}

const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

/** Share → "SVE-XXXX-XXXX-…" (Base32 in groups of 4). */
export function encodeShare({ setId, threshold, total, x, y }) {
  const body = new Uint8Array([CODE_VERSION, ...setId, threshold, total, x, ...y]);
  const c = crc16(body);
  const all = new Uint8Array([...body, c >> 8, c & 0xff]);
  return `SVE-${base32Encode(all).match(/.{1,4}/g).join('-')}`;
}

/** Code text → share. Throws SHARE_FORMAT (not a code) or SHARE_TYPO (checksum wrong). */
export function decodeShare(text) {
  const s = String(text ?? '').toUpperCase().replace(/\s+/g, '').replace(/^SVE-?/, '');
  const bytes = base32Decode(s);
  if (!bytes || bytes.length !== 1 + 4 + 3 + SECRET_BYTES + 2 || bytes[0] !== CODE_VERSION) throw new Error('SHARE_FORMAT');
  const body = bytes.slice(0, -2);
  if (crc16(body) !== ((bytes.at(-2) << 8) | bytes.at(-1))) throw new Error('SHARE_TYPO');
  const [threshold, total, x] = body.slice(5, 8);
  if (!(threshold >= 2 && total >= threshold && x >= 1 && x <= total)) throw new Error('SHARE_FORMAT');
  return { setId: body.slice(1, 5), threshold, total, x, y: body.slice(8) };
}

/**
 * Make a new set. Returns the record field and the codes (shown once, then printed).
 * Making a new set makes every older code useless.
 */
export async function createEmergency(dataKeyRaw, { threshold = 2, total = 3, iterations = EMERGENCY_ITERATIONS } = {}) {
  threshold = Math.round(Number(threshold));
  total = Math.round(Number(total));
  if (!(threshold >= 2 && total >= threshold && total <= 10)) throw new Error('EMERGENCY_PARAMS');
  const secret = randomBytes(SECRET_BYTES);
  const setId = randomBytes(4);
  const emergency = {
    ...(await wrapWithPassword(dataKeyRaw, secret, iterations, AAD.emergency)),
    setId: hex(setId), threshold, total, createdAt: Date.now(),
  };
  const codes = split(secret, total, threshold).map((s) => encodeShare({ setId, threshold, total, x: s.x, y: s.y }));
  secret.fill(0);
  return { emergency, codes };
}

/**
 * Check a list of typed / scanned codes against the vault's current set.
 * @returns {{ shares, need, have, problems: { index, code }[] }}
 */
export function checkCodes(emergency, texts) {
  const shares = [];
  const problems = [];
  const seen = new Set();
  (texts || []).forEach((text, index) => {
    if (!String(text ?? '').trim()) return;
    let s;
    try { s = decodeShare(text); } catch (e) { problems.push({ index, code: e.message }); return; }
    if (hex(s.setId) !== emergency?.setId) { problems.push({ index, code: 'SHARE_OTHER_SET' }); return; }
    if (seen.has(s.x)) { problems.push({ index, code: 'SHARE_DUPLICATE' }); return; }
    seen.add(s.x);
    shares.push(s);
  });
  return { shares, need: emergency?.threshold || 0, have: shares.length, problems };
}

/** K codes → the vault's data key. Throws EMERGENCY_OFF, SHARE_* or SHARE_NOT_ENOUGH. */
export async function unlockWithCodes(record, texts) {
  const em = record?.emergency;
  if (!em?.wrapped) throw new Error('EMERGENCY_OFF');
  const r = checkCodes(em, texts);
  if (r.problems.length) throw new Error(r.problems[0].code);
  if (r.have < r.need) throw new Error('SHARE_NOT_ENOUGH');
  const secret = combine(r.shares.slice(0, r.need));
  try {
    return await unwrap(secret, em.kdf, em.wrapped, 'SHARE_WRONG', AAD.emergency);
  } finally {
    secret.fill(0);
  }
}

/** What the UI may know about the current set (no secrets). */
export function emergencyInfo(record) {
  const em = record?.emergency;
  return em?.wrapped ? { enabled: true, threshold: em.threshold, total: em.total, createdAt: em.createdAt, setId: em.setId } : { enabled: false };
}

