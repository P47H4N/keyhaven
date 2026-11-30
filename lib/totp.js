// TOTP (RFC 6238) two-factor codes, computed with Web Crypto only.
// Accepts a bare Base32 secret ("JBSW Y3DP EHPK 3PXP") or an otpauth:// URI from a QR code.

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const ALGOS = { SHA1: 'SHA-1', 'SHA-1': 'SHA-1', SHA256: 'SHA-256', 'SHA-256': 'SHA-256', SHA512: 'SHA-512', 'SHA-512': 'SHA-512' };

export function base32Decode(text) {
  const s = String(text).toUpperCase().replace(/[\s-]/g, '').replace(/=+$/, '');
  if (!s || /[^A-Z2-7]/.test(s)) return null;
  const out = [];
  let bits = 0;
  let value = 0;
  for (const ch of s) {
    value = (value << 5) | B32.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

/** { secret: Uint8Array, algorithm, digits, period, issuer, account } or null when not a valid TOTP secret. */
export function parseTotp(input) {
  const text = String(input ?? '').trim();
  if (!text) return null;
  let secret = text;
  let algorithm = 'SHA-1';
  let digits = 6;
  let period = 30;
  let issuer = '';
  let account = '';
  if (/^otpauth:/i.test(text)) {
    let u;
    try { u = new URL(text); } catch { return null; }
    if (u.host.toLowerCase() !== 'totp') return null;
    const q = u.searchParams;
    secret = q.get('secret') || '';
    algorithm = ALGOS[(q.get('algorithm') || 'SHA1').toUpperCase()] || null;
    digits = Number(q.get('digits') || 6);
    period = Number(q.get('period') || 30);
    const label = decodeURIComponent(u.pathname.replace(/^\/+/, ''));
    const colon = label.indexOf(':');
    issuer = q.get('issuer') || (colon > 0 ? label.slice(0, colon) : '');
    account = colon > 0 ? label.slice(colon + 1).trim() : label;
  }
  const bytes = base32Decode(secret);
  if (!bytes || bytes.length < 5 || !algorithm) return null;
  if (!(digits >= 6 && digits <= 10) || !(period >= 10 && period <= 300)) return null;
  return { secret: bytes, algorithm, digits, period, issuer, account };
}

export function isValidTotp(input) {
  return !!parseTotp(input);
}

/** HOTP value for one counter (RFC 4226). */
export async function hotp(secret, counter, { algorithm = 'SHA-1', digits = 6 } = {}) {
  const key = await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: algorithm }, false, ['sign']);
  const msg = new Uint8Array(8);
  let c = counter;
  for (let i = 7; i >= 0; i--) { msg[i] = c & 0xff; c = Math.floor(c / 256); }
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, msg));
  const off = mac[mac.length - 1] & 0x0f;
  const bin = ((mac[off] & 0x7f) << 24) | (mac[off + 1] << 16) | (mac[off + 2] << 8) | mac[off + 3];
  return String(bin % 10 ** digits).padStart(digits, '0');
}

/** Current code: { code, remaining (seconds), period } or null for an invalid secret. */
export async function totpCode(input, now = Date.now()) {
  const p = parseTotp(input);
  if (!p) return null;
  const seconds = Math.floor(now / 1000);
  const code = await hotp(p.secret, Math.floor(seconds / p.period), p);
  return { code, remaining: p.period - (seconds % p.period), period: p.period };
}
