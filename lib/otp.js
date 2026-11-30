// Authenticator accounts: otpauth:// links, codes (TOTP, HOTP, Steam), Google Authenticator's
// export format (otpauth-migration://, a small protobuf) and other apps' export files.
// Pure logic, no chrome.* or DOM, so it is unit-testable.

import { base32Decode } from './totp.js';

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEAM_CHARS = '23456789BCDFGHJKMNPQRTVWXY';
export const OTP_KINDS = ['totp', 'hotp', 'steam'];
export const OTP_ALGOS = ['SHA1', 'SHA256', 'SHA512'];
const WEB_ALGO = { SHA1: 'SHA-1', SHA256: 'SHA-256', SHA512: 'SHA-512' };

export function base32Encode(bytes) {
  let out = '';
  let bits = 0;
  let value = 0;
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

/** "jbsw y3dp-ehpk 3pxp==" → "JBSWY3DPEHPK3PXP", or '' when it is not Base32. */
export function cleanSecret(text) {
  const s = String(text ?? '').toUpperCase().replace(/[\s-]/g, '').replace(/=+$/, '');
  const bytes = base32Decode(s);
  return bytes && bytes.length >= 5 ? s : '';
}

const normAlgo = (a) => {
  const k = String(a || 'SHA1').toUpperCase().replace('-', '');
  return OTP_ALGOS.includes(k) ? k : null;
};

/**
 * Validate an account's code settings. Returns the cleaned fields or null.
 * { issuer, account, secret, kind, algorithm, digits, period, counter }
 */
export function normalizeOtp(o) {
  if (!o) return null;
  const kind = OTP_KINDS.includes(String(o.kind || '').toLowerCase()) ? String(o.kind).toLowerCase() : 'totp';
  const secret = cleanSecret(o.secret);
  const algorithm = kind === 'steam' ? 'SHA1' : normAlgo(o.algorithm);
  const digits = kind === 'steam' ? 5 : Number(o.digits ?? 6);
  const period = Number(o.period ?? 30);
  const counter = Math.max(0, Math.floor(Number(o.counter ?? 0)) || 0);
  if (!secret || !algorithm) return null;
  if (kind !== 'steam' && !(Number.isInteger(digits) && digits >= 6 && digits <= 10)) return null;
  if (!(Number.isInteger(period) && period >= 10 && period <= 300)) return null;
  return {
    issuer: String(o.issuer ?? '').trim().slice(0, 200),
    account: String(o.account ?? '').trim().slice(0, 300),
    secret, kind, algorithm, digits, period, counter,
  };
}

/** Read an otpauth:// link (totp, hotp or steam) or a bare Base32 secret. */
export function parseOtpUri(input) {
  const text = String(input ?? '').trim();
  if (!text) return null;
  if (!/^otpauth:/i.test(text)) return normalizeOtp({ secret: text });
  let u;
  try { u = new URL(text); } catch { return null; }
  let kind = u.host.toLowerCase();
  if (!OTP_KINDS.includes(kind)) return null;
  const q = u.searchParams;
  if ((q.get('encoder') || '').toLowerCase() === 'steam') kind = 'steam';
  let label;
  try { label = decodeURIComponent(u.pathname.replace(/^\/+/, '')); } catch { label = u.pathname.replace(/^\/+/, ''); }
  const colon = label.indexOf(':');
  const issuer = q.get('issuer') || (colon > 0 ? label.slice(0, colon) : '');
  const account = colon > 0 ? label.slice(colon + 1).trim() : label;
  return normalizeOtp({
    kind, issuer, account,
    secret: q.get('secret') || '',
    algorithm: q.get('algorithm') || 'SHA1',
    digits: q.get('digits') || (kind === 'steam' ? 5 : 6),
    period: q.get('period') || 30,
    counter: q.get('counter') || 0,
  });
}

/** The otpauth:// link for an account (what a QR code on a website contains). */
export function buildOtpUri(a) {
  const kind = a.kind === 'hotp' ? 'hotp' : 'totp';
  const label = a.issuer ? `${encodeURIComponent(a.issuer)}:${encodeURIComponent(a.account || '')}` : encodeURIComponent(a.account || a.issuer || 'account');
  const q = [`secret=${a.secret}`];
  if (a.issuer) q.push(`issuer=${encodeURIComponent(a.issuer)}`);
  if (a.algorithm && a.algorithm !== 'SHA1') q.push(`algorithm=${a.algorithm}`);
  if (a.kind === 'steam') q.push('encoder=steam', 'digits=5');
  else if (a.digits && a.digits !== 6) q.push(`digits=${a.digits}`);
  if (kind === 'totp' && a.period && a.period !== 30) q.push(`period=${a.period}`);
  if (kind === 'hotp') q.push(`counter=${a.counter || 0}`);
  return `otpauth://${kind}/${label}?${q.join('&')}`;
}

async function hmacTruncate(secretBytes, counter, algorithm) {
  const key = await crypto.subtle.importKey('raw', secretBytes, { name: 'HMAC', hash: WEB_ALGO[algorithm] || 'SHA-1' }, false, ['sign']);
  const msg = new Uint8Array(8);
  let c = counter;
  for (let i = 7; i >= 0; i--) { msg[i] = c & 0xff; c = Math.floor(c / 256); }
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, msg));
  const off = mac[mac.length - 1] & 0x0f;
  return ((mac[off] & 0x7f) << 24) | (mac[off + 1] << 16) | (mac[off + 2] << 8) | mac[off + 3];
}

async function codeAt(a, counter) {
  const bin = await hmacTruncate(base32Decode(a.secret), counter, a.algorithm);
  if (a.kind === 'steam') {
    let v = bin;
    let s = '';
    for (let i = 0; i < 5; i++) { s += STEAM_CHARS[v % STEAM_CHARS.length]; v = Math.floor(v / STEAM_CHARS.length); }
    return s;
  }
  return String(bin % 10 ** a.digits).padStart(a.digits, '0');
}

/**
 * Codes for an account at time `now` (ms).
 * TOTP/Steam: { code, next, remaining, period }. HOTP: { code, counter } for the stored counter.
 */
export async function otpCodes(account, now = Date.now()) {
  const a = normalizeOtp(account);
  if (!a) return null;
  if (a.kind === 'hotp') return { code: await codeAt(a, a.counter), counter: a.counter };
  const seconds = Math.floor(now / 1000);
  const step = Math.floor(seconds / a.period);
  const [code, next] = await Promise.all([codeAt(a, step), codeAt(a, step + 1)]);
  return { code, next, remaining: a.period - (seconds % a.period), period: a.period };
}

// ---------- Google Authenticator export (otpauth-migration://offline?data=…) ----------

const GA_ALGO = { 1: 'SHA1', 2: 'SHA256', 3: 'SHA512' };
const GA_ALGO_NUM = { SHA1: 1, SHA256: 2, SHA512: 3 };

function b64ToBytes(s) {
  const bin = atob(String(s).replace(/-/g, '+').replace(/_/g, '/').replace(/\s/g, '+') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function bytesToB64(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function readProto(bytes) {
  const fields = [];
  let i = 0;
  const varint = () => {
    let v = 0;
    let mulr = 1;
    for (;;) {
      if (i >= bytes.length) throw new Error('MIGRATION_FORMAT');
      const b = bytes[i++];
      v += (b & 0x7f) * mulr;
      mulr *= 128;
      if (!(b & 0x80)) return v;
    }
  };
  while (i < bytes.length) {
    const tag = varint();
    const field = Math.floor(tag / 8);
    const wire = tag & 7;
    if (wire === 0) fields.push([field, varint()]);
    else if (wire === 2) {
      const len = varint();
      if (i + len > bytes.length) throw new Error('MIGRATION_FORMAT');
      fields.push([field, bytes.slice(i, i + len)]);
      i += len;
    } else if (wire === 1) i += 8;
    else if (wire === 5) i += 4;
    else throw new Error('MIGRATION_FORMAT');
  }
  return fields;
}

/** Decode one Google Authenticator export link. { accounts, batchIndex, batchSize, batchId } */
export function decodeMigration(uri) {
  const text = String(uri ?? '').trim();
  const m = text.match(/^otpauth-migration:\/\/offline\?(?:.*&)?data=([^&]+)/i);
  if (!m) throw new Error('MIGRATION_FORMAT');
  let data;
  try { data = b64ToBytes(decodeURIComponent(m[1])); } catch { throw new Error('MIGRATION_FORMAT'); }
  const dec = new TextDecoder();
  const out = { accounts: [], batchIndex: 0, batchSize: 1, batchId: 0 };
  for (const [f, v] of readProto(data)) {
    if (f === 1 && v instanceof Uint8Array) {
      const p = { secret: '', name: '', issuer: '', algorithm: 1, digits: 1, type: 2, counter: 0 };
      for (const [g, w] of readProto(v)) {
        if (g === 1) p.secret = base32Encode(w);
        else if (g === 2) p.name = dec.decode(w);
        else if (g === 3) p.issuer = dec.decode(w);
        else if (g === 4) p.algorithm = w;
        else if (g === 5) p.digits = w;
        else if (g === 6) p.type = w;
        else if (g === 7) p.counter = w;
      }
      let account = p.name;
      let issuer = p.issuer;
      const colon = account.indexOf(':');
      if (colon > 0) {
        if (!issuer) issuer = account.slice(0, colon);
        if (account.slice(0, colon) === issuer) account = account.slice(colon + 1).trim();
      }
      const acc = normalizeOtp({
        kind: p.type === 1 ? 'hotp' : 'totp',
        issuer, account, secret: p.secret,
        algorithm: GA_ALGO[p.algorithm] || 'SHA1',
        digits: p.digits === 2 ? 8 : 6,
        period: 30, counter: p.counter,
      });
      if (acc) out.accounts.push(acc);
    } else if (f === 3) out.batchSize = v || 1;
    else if (f === 4) out.batchIndex = v || 0;
    else if (f === 5) out.batchId = v || 0;
  }
  return out;
}

function writeVarint(out, v) {
  let n = Math.max(0, Math.floor(v));
  while (n >= 128) { out.push((n % 128) | 0x80); n = Math.floor(n / 128); }
  out.push(n);
}

function writeField(out, field, value) {
  if (value instanceof Uint8Array) {
    writeVarint(out, field * 8 + 2);
    writeVarint(out, value.length);
    out.push(...value);
  } else {
    writeVarint(out, field * 8);
    writeVarint(out, value);
  }
}

/**
 * Google Authenticator transfer links for accounts, `perBatch` per QR code.
 * Steam accounts are left out (Google Authenticator cannot show them).
 */
export function encodeMigration(accounts, { perBatch = 10, batchId = Math.floor(Math.random() * 2 ** 31) } = {}) {
  const list = accounts.map(normalizeOtp).filter((a) => a && a.kind !== 'steam');
  const enc = new TextEncoder();
  const batches = [];
  for (let i = 0; i < list.length; i += perBatch) batches.push(list.slice(i, i + perBatch));
  return batches.map((batch, idx) => {
    const out = [];
    for (const a of batch) {
      const p = [];
      writeField(p, 1, base32Decode(a.secret));
      writeField(p, 2, enc.encode(a.issuer ? `${a.issuer}:${a.account}` : a.account));
      writeField(p, 3, enc.encode(a.issuer));
      writeField(p, 4, GA_ALGO_NUM[a.algorithm] || 1);
      writeField(p, 5, a.digits === 8 ? 2 : 1);
      writeField(p, 6, a.kind === 'hotp' ? 1 : 2);
      if (a.kind === 'hotp') writeField(p, 7, a.counter);
      writeField(out, 1, Uint8Array.from(p));
    }
    writeField(out, 2, 1);
    writeField(out, 3, batches.length);
    writeField(out, 4, idx);
    writeField(out, 5, batchId);
    return `otpauth-migration://offline?data=${encodeURIComponent(bytesToB64(Uint8Array.from(out)))}`;
  });
}

// ---------- other apps' export files ----------

const pick = (...v) => v.find((x) => x != null && x !== '');

/**
 * Accounts from pasted text or an export file: otpauth:// and otpauth-migration:// links
 * (one per line), Aegis (unencrypted JSON), 2FAS (.2fas, unencrypted), andOTP JSON,
 * Bitwarden JSON. Returns { accounts, format, encrypted, invalid, batches }.
 */
export function parseOtpImport(text) {
  const raw = String(text ?? '').trim().replace(/^\uFEFF/, '');
  const res = { accounts: [], format: 'text', encrypted: false, invalid: 0, batches: [] };
  const add = (o) => { const a = normalizeOtp(o); if (a) res.accounts.push(a); else res.invalid++; };
  if (!raw) return res;
  if (raw[0] === '{' || raw[0] === '[') {
    let j;
    try { j = JSON.parse(raw); } catch { j = null; }
    if (j) {
      if (j.db !== undefined && j.header) {
        res.format = 'aegis';
        if (typeof j.db === 'string') { res.encrypted = true; return res; }
        for (const e of j.db?.entries || []) {
          add({ kind: e.type, issuer: e.issuer, account: e.name, secret: e.info?.secret, algorithm: e.info?.algo, digits: e.info?.digits, period: e.info?.period, counter: e.info?.counter });
        }
        return res;
      }
      if (Array.isArray(j.services) || j.servicesEncrypted) {
        res.format = '2fas';
        if (j.servicesEncrypted && !(j.services || []).length) { res.encrypted = true; return res; }
        for (const s of j.services || []) {
          const o = s.otp || {};
          add({ kind: (o.tokenType || 'TOTP').toLowerCase(), issuer: pick(o.issuer, s.name), account: pick(o.account, o.label, ''), secret: s.secret, algorithm: o.algorithm, digits: o.digits, period: o.period, counter: o.counter });
        }
        return res;
      }
      if (Array.isArray(j) && j.some((e) => e && 'secret' in e)) {
        res.format = 'andotp';
        for (const e of j) {
          const label = String(e.label || '');
          const colon = label.indexOf(':');
          add({ kind: (e.type || 'TOTP').toLowerCase(), issuer: pick(e.issuer, colon > 0 ? label.slice(0, colon) : ''), account: colon > 0 && !e.issuer ? label.slice(colon + 1) : label, secret: e.secret, algorithm: e.algorithm, digits: e.digits, period: e.period, counter: e.counter });
        }
        return res;
      }
      if (Array.isArray(j.items)) {
        res.format = 'bitwarden';
        if (j.encrypted) { res.encrypted = true; return res; }
        for (const it of j.items) {
          const totp = it?.login?.totp;
          if (!totp) continue;
          const a = parseOtpUri(totp);
          if (a) res.accounts.push({ ...a, issuer: a.issuer || it.name || '', account: a.account || it.login.username || '' });
          else res.invalid++;
        }
        return res;
      }
    }
  }
  for (const line of raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
    const found = line.match(/otpauth(?:-migration)?:\/\/\S+/i);
    if (!found) { if (/^[A-Z2-7=\s-]{16,}$/i.test(line)) add({ secret: line }); continue; }
    if (/^otpauth-migration:/i.test(found[0])) {
      res.format = 'google';
      try {
        const m = decodeMigration(found[0]);
        res.accounts.push(...m.accounts);
        res.batches.push({ index: m.batchIndex, size: m.batchSize, id: m.batchId });
      } catch { res.invalid++; }
    } else {
      const a = parseOtpUri(found[0]);
      if (a) res.accounts.push(a); else res.invalid++;
    }
  }
  return res;
}

/** Same account? (same secret, kind and settings) — used to skip duplicates on import. */
export function otpKey(a) {
  return [a.kind, a.secret, a.algorithm, a.digits, a.period].join('|');
}

/** "123 456" / "1234 5678" for display. */
export function formatCode(code) {
  const s = String(code || '');
  if (s.length === 6) return `${s.slice(0, 3)} ${s.slice(3)}`;
  if (s.length === 8) return `${s.slice(0, 4)} ${s.slice(4)}`;
  return s;
}
