// Item types that are only a set of named fields: SSH key, API key, Wi-Fi, software licence,
// crypto wallet, bank account / mobile wallet. One schema drives validation (lib/vault.js),
// what lists may show (background/core.js summary), the editor and the popup's detail view.
// Pure data and functions: no DOM, no chrome.*.
//
// Field flags:
//   secret     never in a list summary; shown masked, copied with clipboard auto-clear
//   protect    not even sent to the editor or detail view: shown only after the master
//              password is entered again (entry:reveal). An edit that leaves it empty keeps it.
//   multiline  a textarea;  mono  monospace;  options  a <select>;  check  a checkbox

/** @typedef {{ key: string, label: string, max?: number, secret?: boolean, protect?: boolean, multiline?: boolean, mono?: boolean, options?: [string, string][], check?: boolean, placeholder?: string }} FieldSpec */

/** @type {[string, string][]} */
export const BANK_KINDS = [
  ['bank', 'ব্যাংক অ্যাকাউন্ট'], ['bkash', 'bKash'], ['nagad', 'Nagad'], ['rocket', 'Rocket'], ['upay', 'Upay'], ['other', 'অন্য'],
];
/** @type {[string, string][]} */
export const WIFI_SECURITY = [['WPA', 'WPA / WPA2 / WPA3'], ['WEP', 'WEP'], ['nopass', 'পাসওয়ার্ড নেই']];

/**
 * @type {Record<string, { label: string, icon: string, fields: FieldSpec[], need: string[], main?: string, sub: (e: any) => string }>}
 * need: at least one of these fields must be filled. main: the field the list's copy button copies.
 */
export const FIELD_TYPES = {
  ssh: {
    label: 'SSH key', icon: 'terminal', need: ['privateKey', 'publicKey'], main: 'privateKey',
    fields: [
      { key: 'host', label: 'সার্ভার / হোস্ট', max: 300, placeholder: 'user@example.com:22' },
      { key: 'username', label: 'ইউজারনেম', max: 200 },
      { key: 'privateKey', label: 'Private key', max: 20000, secret: true, multiline: true, mono: true, placeholder: '-----BEGIN OPENSSH PRIVATE KEY-----' },
      { key: 'passphrase', label: 'Key-এর passphrase', max: 1000, secret: true },
      { key: 'publicKey', label: 'Public key', max: 10000, multiline: true, mono: true, placeholder: 'ssh-ed25519 AAAA…' },
      { key: 'fingerprint', label: 'Fingerprint', max: 200, mono: true, placeholder: 'SHA256:…' },
    ],
    sub: (e) => [e.username && e.host ? `${e.username}@${e.host}` : e.host || e.username, keyKind(e.publicKey || e.privateKey)].filter(Boolean).join(' · '),
  },
  apikey: {
    label: 'API key / টোকেন', icon: 'apikey', need: ['key'], main: 'key',
    fields: [
      { key: 'service', label: 'সার্ভিস', max: 200, placeholder: 'যেমন: OpenWeather, GitHub' },
      { key: 'keyId', label: 'Key ID / Client ID', max: 500, mono: true },
      { key: 'key', label: 'API key / টোকেন', max: 5000, secret: true, mono: true },
      { key: 'secretKey', label: 'Secret / Client secret', max: 5000, secret: true, mono: true },
      { key: 'endpoint', label: 'ঠিকানা (endpoint)', max: 2000, placeholder: 'https://api.example.com' },
      { key: 'expires', label: 'মেয়াদ শেষ', max: 10, placeholder: 'YYYY-MM-DD' },
    ],
    sub: (e) => [e.service, e.expires && `⏳ ${e.expires}`].filter(Boolean).join(' · '),
  },
  wifi: {
    label: 'Wi-Fi', icon: 'wifi', need: ['ssid'], main: 'password',
    fields: [
      { key: 'ssid', label: 'নেটওয়ার্কের নাম (SSID)', max: 64 },
      { key: 'password', label: 'Wi-Fi পাসওয়ার্ড', max: 200, secret: true },
      { key: 'security', label: 'নিরাপত্তা', options: WIFI_SECURITY },
      { key: 'hidden', label: 'লুকানো নেটওয়ার্ক (নাম দেখায় না)', check: true },
      { key: 'location', label: 'কোথায়', max: 200, placeholder: 'যেমন: বাসা, অফিস' },
    ],
    sub: (e) => [e.ssid, e.location].filter(Boolean).join(' · '),
  },
  license: {
    label: 'সফটওয়্যার লাইসেন্স', icon: 'license', need: ['key'], main: 'key',
    fields: [
      { key: 'product', label: 'সফটওয়্যার', max: 200 },
      { key: 'version', label: 'ভার্সন', max: 60 },
      { key: 'key', label: 'লাইসেন্স key', max: 5000, secret: true, multiline: true, mono: true },
      { key: 'licensee', label: 'কার নামে', max: 200 },
      { key: 'email', label: 'রেজিস্টার করা ইমেইল', max: 300 },
      { key: 'orderNumber', label: 'অর্ডার নম্বর', max: 200 },
      { key: 'purchased', label: 'কেনার তারিখ', max: 10, placeholder: 'YYYY-MM-DD' },
      { key: 'expires', label: 'মেয়াদ শেষ', max: 10, placeholder: 'YYYY-MM-DD' },
    ],
    sub: (e) => [e.product, e.version, e.licensee].filter(Boolean).join(' · '),
  },
  wallet: {
    label: 'ক্রিপ্টো ওয়ালেট', icon: 'wallet', need: ['seed', 'privateKey', 'address'],
    fields: [
      { key: 'network', label: 'নেটওয়ার্ক / কয়েন', max: 100, placeholder: 'যেমন: Bitcoin, Ethereum' },
      { key: 'walletApp', label: 'ওয়ালেট অ্যাপ', max: 100, placeholder: 'যেমন: MetaMask, Ledger' },
      { key: 'address', label: 'পাবলিক ঠিকানা', max: 300, mono: true },
      { key: 'seed', label: 'Seed phrase (recovery words)', max: 1000, secret: true, protect: true, multiline: true, mono: true },
      { key: 'seedPassphrase', label: 'Seed-এর বাড়তি passphrase', max: 500, secret: true, protect: true },
      { key: 'privateKey', label: 'Private key', max: 500, secret: true, protect: true, mono: true },
    ],
    sub: (e) => [e.network, e.walletApp, shortAddress(e.address)].filter(Boolean).join(' · '),
  },
  bank: {
    label: 'ব্যাংক / মোবাইল ব্যাংকিং', icon: 'bank', need: ['accountNumber', 'mobile'], main: 'accountNumber',
    fields: [
      { key: 'kind', label: 'ধরন', options: BANK_KINDS },
      { key: 'bankName', label: 'ব্যাংকের নাম', max: 200 },
      { key: 'accountName', label: 'অ্যাকাউন্টের নাম', max: 200 },
      { key: 'accountNumber', label: 'অ্যাকাউন্ট নম্বর', max: 60, secret: true, mono: true },
      { key: 'mobile', label: 'মোবাইল নম্বর (bKash / Nagad / Rocket)', max: 30, mono: true },
      { key: 'branch', label: 'শাখা', max: 200 },
      { key: 'routing', label: 'রাউটিং নম্বর', max: 30, mono: true },
      { key: 'swift', label: 'SWIFT / BIC', max: 20, mono: true },
      { key: 'iban', label: 'IBAN', max: 40, mono: true },
      { key: 'pin', label: 'PIN', max: 20, secret: true, mono: true },
    ],
    sub: (e) => {
      const kind = (BANK_KINDS.find(([k]) => k === e.kind) || [])[1];
      const last = String(e.accountNumber || e.mobile || '').replace(/\D/g, '').slice(-4);
      return [e.kind === 'bank' || !e.kind ? e.bankName || kind : kind, last && `•••• ${last}`].filter(Boolean).join(' · ');
    },
  },
};

export const FIELD_TYPE_NAMES = Object.keys(FIELD_TYPES);

/** The field a list's copy button copies, when it is filled ('' when there is none). */
export function mainKey(e) {
  const spec = FIELD_TYPES[e?.type];
  if (!spec?.main) return '';
  if (e[spec.main]) return spec.main;
  return e.type === 'bank' && e.mobile ? 'mobile' : ''; // bKash / Nagad / Rocket: the wallet number
}

/** "ed25519" / "rsa" from an SSH key's text, for the list. */
export function keyKind(text) {
  const s = String(text || '');
  const m = s.match(/^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp\d+|sk-ssh-ed25519@openssh\.com|sk-ecdsa-sha2-nistp256@openssh\.com)\s/);
  if (m) return m[1].replace(/^ssh-|^sk-ssh-/, '').replace(/@openssh\.com$/, '').replace(/^ecdsa-sha2-/, 'ecdsa ');
  if (/BEGIN RSA PRIVATE KEY/.test(s)) return 'rsa';
  if (/BEGIN EC PRIVATE KEY/.test(s)) return 'ecdsa';
  return '';
}

export function shortAddress(a) {
  const s = String(a || '').trim();
  return s.length > 16 ? `${s.slice(0, 8)}…${s.slice(-6)}` : s;
}

/** Validate and normalise the type-specific fields. Throws ENTRY_NEEDS_VALUE. */
export function cleanFields(type, input, existing) {
  const spec = FIELD_TYPES[type];
  const out = {};
  for (const f of spec.fields) {
    if (f.check) { out[f.key] = input[f.key] === true || input[f.key] === 'true'; continue; }
    let v = String(input[f.key] ?? '');
    if (f.options) { out[f.key] = f.options.some(([k]) => k === v) ? v : f.options[0][0]; continue; }
    v = f.multiline ? v.replace(/\r\n/g, '\n').slice(0, f.max) : v.slice(0, f.max).trim();
    if (f.multiline) v = v.replace(/^\s+|\s+$/g, '');
    // A protected value never reaches the editor, so an empty one on an edit means "keep it".
    if (f.protect && !v && existing?.type === type && existing[f.key]) v = existing[f.key];
    out[f.key] = v;
  }
  if (type === 'wallet' && out.seed) out.seed = out.seed.split(/\s+/).filter(Boolean).join(' ');
  if (!spec.need.some((k) => out[k])) throw new Error('ENTRY_NEEDS_VALUE');
  return out;
}

/** A title for a new item when the user left it empty. */
export function defaultTitle(type, e) {
  if (type === 'ssh') return e.host || e.username || 'SSH key';
  if (type === 'apikey') return e.service || 'API key';
  if (type === 'wifi') return e.ssid;
  if (type === 'license') return e.product || 'License';
  if (type === 'wallet') return [e.network, e.walletApp].filter(Boolean).join(' · ') || 'Wallet';
  if (type === 'bank') return e.bankName || (BANK_KINDS.find(([k]) => k === e.kind) || [])[1] || 'Bank';
  return '';
}

/** The keys of a type's protected fields. */
export const protectedKeys = (type) => (FIELD_TYPES[type]?.fields || []).filter((f) => f.protect).map((f) => f.key);

/** Strip protected values before an entry leaves the service worker; say which are set. */
export function withoutProtected(e) {
  const keys = protectedKeys(e.type);
  if (!keys.length) return e;
  const out = { ...e, protectedSet: {} };
  for (const k of keys) { out.protectedSet[k] = !!e[k]; delete out[k]; }
  return out;
}

const wifiEscape = (s) => String(s).replace(/([\\;,:"])/g, '\\$1');

/** The text of a "join this Wi-Fi" QR code (the format phone cameras understand). */
export function wifiQrText(e) {
  const sec = e.security === 'nopass' || !e.password ? 'nopass' : e.security || 'WPA';
  return `WIFI:T:${sec};S:${wifiEscape(e.ssid)};${sec === 'nopass' ? '' : `P:${wifiEscape(e.password)};`}${e.hidden ? 'H:true;' : ''};`;
}

// ---------- 2FA recovery codes (on authenticator accounts) ----------

export const RECOVERY_CODES_MAX = 50;

/**
 * Backup codes a site gives when 2FA is turned on. Input: a list of { code, used } or
 * pasted text (one code per line, or separated by spaces/commas). Duplicates are dropped.
 */
export function cleanRecoveryCodes(input) {
  const rows = Array.isArray(input)
    ? input.map((r) => (typeof r === 'string' ? { code: r, used: false } : { code: String(r?.code ?? ''), used: r?.used === true }))
    : String(input ?? '').split(/[\r\n,;]+|\s{2,}|\t/).map((code) => ({ code, used: false }));
  const seen = new Set();
  const out = [];
  for (const r of rows) {
    const code = r.code.replace(/^\s*(\d+[.)]\s+|[-*•]\s*)/, '').trim().slice(0, 100);
    if (!code || seen.has(code)) continue;
    seen.add(code);
    out.push({ code, used: r.used });
    if (out.length >= RECOVERY_CODES_MAX) break;
  }
  return out;
}
