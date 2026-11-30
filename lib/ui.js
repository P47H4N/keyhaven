// Shared helpers for the popup and the vault page.
// DOM is always built with createElement/textContent — never innerHTML with user data.

import { maskUsername } from './mask.js';
import { t, num, locale } from './i18n.js';
import { totpCode } from './totp.js';
import { FIELD_TYPES } from './itemtypes.js';

export { t, num, locale, getLang, setLang, translateDom } from './i18n.js';

export async function send(type, payload = {}) {
  const res = await chrome.runtime.sendMessage({ type, ...payload });
  if (!res) throw Object.assign(new Error('NO_RESPONSE'), { code: 'NO_RESPONSE' });
  if (!res.ok) {
    if (res.error === 'FORBIDDEN') await reloadStaleWorker();
    throw Object.assign(new Error(res.error), { code: res.error, waitMs: res.waitMs, triesLeft: res.triesLeft });
  }
  return res;
}

// An extension page rejected as FORBIDDEN means the service worker is still running
// older code than this page (the files were updated but the extension was not reloaded).
// Reload the extension once; the new service worker reopens this page afterwards.
async function reloadStaleWorker() {
  if (location.protocol !== 'chrome-extension:') return;
  const last = Number(localStorage.getItem('svStaleReloadAt')) || 0;
  if (Date.now() - last < 60_000) return; // already tried: don't loop
  localStorage.setItem('svStaleReloadAt', String(Date.now()));
  const page = location.pathname.endsWith('/options/options.html') ? location.href : chrome.runtime.getURL('options/options.html');
  await chrome.storage.local.set({ reopenAfterReload: page });
  chrome.runtime.reload();
}

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'text') el.textContent = v;
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export const $ = (sel, root = document) => root.querySelector(sel);

export function show(el, on = true) {
  el.hidden = !on;
}

// ---------- icons (24×24 stroke icons drawn here; no icon font or remote files) ----------

const ICONS = {
  copy: [['rect', { x: 9, y: 9, width: 11, height: 11, rx: 2 }], ['path', { d: 'M5 15V5a2 2 0 0 1 2-2h8' }]],
  user: [['circle', { cx: 12, cy: 8, r: 4 }], ['path', { d: 'M4 21a8 8 0 0 1 16 0' }]],
  key: [['circle', { cx: 7.5, cy: 15.5, r: 4.5 }], ['path', { d: 'M10.7 12.3 21 2M17 6l3 3M14.5 8.5l2 2' }]],
  eye: [['path', { d: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z' }], ['circle', { cx: 12, cy: 12, r: 3 }]],
  eyeOff: [['path', { d: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z' }], ['circle', { cx: 12, cy: 12, r: 3 }], ['path', { d: 'M3 3l18 18' }]],
  external: [['path', { d: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5' }]],
  edit: [['path', { d: 'M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4' }]],
  trash: [['path', { d: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13' }]],
  plus: [['path', { d: 'M12 5v14M5 12h14' }]],
  lock: [['rect', { x: 5, y: 11, width: 14, height: 10, rx: 2 }], ['path', { d: 'M8 11V7a4 4 0 0 1 8 0v4' }]],
  back: [['path', { d: 'M15 18l-6-6 6-6' }]],
  bolt: [['path', { d: 'M13 2 4 14h7l-1 8 9-12h-7z' }]],
  search: [['circle', { cx: 11, cy: 11, r: 7 }], ['path', { d: 'M20 20l-4-4' }]],
  check: [['path', { d: 'M5 12l5 5 9-10' }]],
  shield: [['path', { d: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z' }]],
  refresh: [['path', { d: 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7' }]],
  fill: [['path', { d: 'M3 12h12M11 8l4 4-4 4M20 4v16' }]],
  download: [['path', { d: 'M12 4v12M7 11l5 5 5-5M4 20h16' }]],
  upload: [['path', { d: 'M12 16V4M7 9l5-5 5 5M4 20h16' }]],
  globe: [['circle', { cx: 12, cy: 12, r: 9 }], ['path', { d: 'M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18' }]],
  list: [['path', { d: 'M4 6h16M4 12h16M4 18h10' }]],
  more: [['circle', { cx: 5, cy: 12, r: 1.2 }], ['circle', { cx: 12, cy: 12, r: 1.2 }], ['circle', { cx: 19, cy: 12, r: 1.2 }]],
  settings: [['path', { d: 'M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1' }], ['circle', { cx: 15, cy: 6, r: 2 }], ['circle', { cx: 9, cy: 12, r: 2 }], ['circle', { cx: 17, cy: 18, r: 2 }]],
  x: [['path', { d: 'M6 6l12 12M18 6L6 18' }]],
  star: [['path', { d: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z' }]],
  tag: [['path', { d: 'M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9z' }], ['circle', { cx: 7.5, cy: 7.5, r: 1.5 }]],
  note: [['path', { d: 'M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h5' }]],
  card: [['rect', { x: 3, y: 5, width: 18, height: 14, rx: 2 }], ['path', { d: 'M3 10h18M7 15h4' }]],
  idcard: [['rect', { x: 3, y: 4, width: 18, height: 16, rx: 2 }], ['circle', { cx: 9, cy: 11, r: 2.5 }], ['path', { d: 'M5.5 17a3.5 3.5 0 0 1 7 0M15 10h3M15 14h3' }]],
  clock: [['circle', { cx: 12, cy: 12, r: 9 }], ['path', { d: 'M12 7v5l3 2' }]],
  sync: [['path', { d: 'M4 12a8 8 0 0 1 14-5.3M20 4v5h-5M20 12a8 8 0 0 1-14 5.3M4 20v-5h5' }]],
  cloud: [['path', { d: 'M7 18h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.2 9.1 4.5 4.5 0 0 0 7 18z' }]],
  folder: [['path', { d: 'M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z' }]],
  undo: [['path', { d: 'M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3' }]],
  history: [['path', { d: 'M3 12a9 9 0 1 0 3-6.7M3 4v5h5M12 7v5l3 2' }]],
  fingerprint: [['path', { d: 'M12 11v3a8 8 0 0 1-2 5M8 12a4 4 0 0 1 8 0v2a11 11 0 0 1-1 4.5M5 11a7 7 0 0 1 14 0v2M17.5 18.5A13 13 0 0 0 19 14' }]],
  code: [['rect', { x: 3, y: 6, width: 18, height: 12, rx: 2 }], ['path', { d: 'M7 12h.01M10.5 12h.01M14 12h.01M17.5 12h.01' }]],
  minus: [['path', { d: 'M5 12h14' }]],
  passkey: [['circle', { cx: 9, cy: 8, r: 3.5 }], ['path', { d: 'M3 20a6 6 0 0 1 9.5-4.9' }], ['circle', { cx: 17.5, cy: 12.5, r: 2.5 }], ['path', { d: 'M17.5 15v6M17.5 18h2' }]],
  scan: [['path', { d: 'M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M4 12h16' }]],
  qr: [['rect', { x: 4, y: 4, width: 6, height: 6, rx: 1 }], ['rect', { x: 14, y: 4, width: 6, height: 6, rx: 1 }], ['rect', { x: 4, y: 14, width: 6, height: 6, rx: 1 }], ['path', { d: 'M14 14h2v2h-2zM18 18h2v2h-2zM14 18h2M18 14h2' }]],
  chevron: [['path', { d: 'M9 6l6 6-6 6' }]],
  sort: [['path', { d: 'M7 4v16M3 16l4 4 4-4M14 6h7M14 12h5M14 18h3' }]],
  keyboard: [['rect', { x: 2, y: 6, width: 20, height: 12, rx: 2 }], ['path', { d: 'M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10' }]],
  alert: [['path', { d: 'M12 3 2 20h20zM12 10v4M12 17h.01' }]],
  terminal: [['rect', { x: 3, y: 4, width: 18, height: 16, rx: 2 }], ['path', { d: 'M7 9l3 3-3 3M13 15h4' }]],
  apikey: [['circle', { cx: 8, cy: 12, r: 4 }], ['path', { d: 'M12 12h9M18 12v3M21 12v2' }]],
  wifi: [['path', { d: 'M2 9a15 15 0 0 1 20 0M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M12 19.5h.01' }]],
  license: [['path', { d: 'M6 3h12v14l-6 4-6-4z' }], ['path', { d: 'M9 8h6M9 12h6' }]],
  wallet: [['path', { d: 'M4 7a2 2 0 0 1 2-2h12v4M4 7v11a2 2 0 0 0 2 2h14V9H6a2 2 0 0 1-2-2z' }], ['circle', { cx: 16, cy: 14.5, r: 1.2 }]],
  bank: [['path', { d: 'M3 10 12 4l9 6M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18' }]],
  paperclip: [['path', { d: 'M20 11.5 12 19.5a5 5 0 0 1-7-7l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7L9.7 17.2a1.7 1.7 0 0 1-2.4-2.4L15 7' }]],
  grip: [['circle', { cx: 9, cy: 6, r: 1 }], ['circle', { cx: 15, cy: 6, r: 1 }], ['circle', { cx: 9, cy: 12, r: 1 }], ['circle', { cx: 15, cy: 12, r: 1 }], ['circle', { cx: 9, cy: 18, r: 1 }], ['circle', { cx: 15, cy: 18, r: 1 }]],
};

export function icon(name, size = 18) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.9, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(k, String(v));
  for (const [tag, attrs] of ICONS[name] || []) {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    svg.append(el);
  }
  return svg;
}

/** Icon-only button with an accessible name and tooltip. */
export function iconButton(name, label, onclick, cls = '') {
  return h('button', { type: 'button', class: `icon-btn ${cls}`, title: label, 'aria-label': label, onclick }, icon(name));
}

// ---------- item presentation ----------

function hue(text) {
  let n = 0;
  for (const ch of String(text)) n = (n * 31 + ch.codePointAt(0)) >>> 0;
  return n % 360;
}

export function displayTitle(e) {
  return e.title || e.site || e.url || t('(নাম নেই)');
}

export const TYPE_ICON = {
  login: 'key', note: 'note', card: 'card', identity: 'idcard', otp: 'code',
  ...Object.fromEntries(Object.entries(FIELD_TYPES).map(([k, v]) => [k, v.icon])),
};
export const TYPE_LABEL = {
  login: 'লগইন', note: 'নোট', card: 'কার্ড', identity: 'ঠিকানা / পরিচয়', otp: '2FA অ্যাকাউন্ট',
  ...Object.fromEntries(Object.entries(FIELD_TYPES).map(([k, v]) => [k, v.label])),
};

export function avatar(e, size = 36) {
  if (e.type && e.type !== 'login') {
    return h('div', { class: 'avatar', 'aria-hidden': 'true', style: `--h:${hue(displayTitle(e))};width:${size}px;height:${size}px` }, icon(TYPE_ICON[e.type], Math.round(size / 2)));
  }
  const label = (displayTitle(e).replace(/^(https?:\/\/)?(www\.)?/i, '')[0] || '?').toUpperCase();
  return h('div', { class: 'avatar', 'aria-hidden': 'true', style: `--h:${hue(e.site || displayTitle(e))};width:${size}px;height:${size}px` }, label);
}

export function usernameText(username, showUsernames) {
  if (!username) return t('(ইউজারনেম নেই)');
  return showUsernames ? username : maskUsername(username);
}

/** Second line under an item's name: the (masked) username for logins, a short hint for the rest. */
export function entrySub(e, showUsernames) {
  if (!e.type || e.type === 'login') return usernameText(e.username, showUsernames);
  if (e.type === 'card' && e.sub === e.title) return e.exp ? t('মেয়াদ {d}', { d: e.exp }) : t('কার্ড');
  return e.sub || t(TYPE_LABEL[e.type]);
}

// ---------- messages ----------

const MESSAGES = {
  LOCKED: 'Vault লক হয়ে গেছে। আবার unlock করুন।',
  WRONG_PASSWORD: 'Master password ভুল।',
  WRONG_RECOVERY: 'Recovery key মেলেনি।',
  RECOVERY_FORMAT: 'Recovery key-তে ঠিক ২৪টা শব্দ লাগবে, তালিকার শব্দগুলোই।',
  PASSWORD_TOO_SHORT: 'Master password কমপক্ষে ১২ অক্ষরের হতে হবে।',
  VAULT_EXISTS: 'Vault আগেই তৈরি করা আছে।',
  NO_VAULT: 'এখনো কোনো vault নেই।',
  NOT_FOUND: 'এই আইটেম আর নেই।',
  PASSKEY_GONE: 'এই passkey অনুরোধ আর খোলা নেই। সাইটে আবার চেষ্টা করুন।',
  SITE_MISMATCH: 'এই পাসওয়ার্ড এই সাইটের নয়, তাই বসানো হয়নি।',
  ENTRY_NEEDS_SITE: 'সাইটের ঠিকানা বা নাম দিন।',
  ENTRY_NEEDS_PASSWORD: 'পাসওয়ার্ড খালি রাখা যাবে না।',
  CSV_FORMAT: 'এটা Chrome-এর পাসওয়ার্ড CSV মনে হচ্ছে না (url ও password কলাম পাওয়া যায়নি)।',
  BACKUP_FORMAT: 'এটা SecureVault-এর ব্যাকআপ ফাইল নয়।',
  BAD_SETTING: 'সেটিংয়ের মান সঠিক নয়।',
  NO_PENDING: 'সেভ করার মতো কিছু আর নেই।',
  NETWORK: 'ইন্টারনেট সংযোগে সমস্যা — breach চেক করা যায়নি। পরে আবার চেষ্টা করুন।',
  ENTRY_NEEDS_CARD: 'কার্ড নম্বর দিন।',
  ENTRY_NEEDS_TITLE: 'একটা নাম দিন।',
  ENTRY_NEEDS_VALUE: 'আসল তথ্যটা দিন (যেমন key, নম্বর বা নেটওয়ার্কের নাম) — শুধু নাম দিয়ে সেভ করা যায় না।',
  ATTACH_TOO_BIG: 'ফাইলটা অনেক বড়। একটা ফাইল সর্বোচ্চ ২ MB হতে পারে।',
  ATTACH_TOO_MANY: 'একটা আইটেমে ১০টার বেশি ফাইল রাখা যায় না।',
  ATTACH_FULL: 'ভল্টে ফাইলের জায়গা শেষ (মোট ২৫ MB)। পুরোনো কিছু ফাইল সরিয়ে আবার চেষ্টা করুন।',
  ATTACH_FORMAT: 'ফাইলটা পড়া যায়নি।',
  PIN_FORMAT: 'PIN-এ ৪ থেকে ১২টা সংখ্যা লাগবে।',
  WRONG_PIN: 'PIN ভুল।',
  QUICK_UNAVAILABLE: 'দ্রুত unlock এখন চলবে না — master password দিন।',
  QUICK_LOCKED_OUT: 'অনেকবার ভুল হয়েছে। এখন master password দিয়েই খুলতে হবে।',
  HELLO_FAILED: 'Windows Hello যাচাই হয়নি।',
  HELLO_UNSUPPORTED: 'এই কম্পিউটারে বা ব্রাউজারে Windows Hello extension থেকে ব্যবহার করা যাচ্ছে না।',
  TOTP_FORMAT: '2FA secret সঠিক নয়। সাইটের দেওয়া Base32 কোড বা otpauth:// লিংক দিন।',
  SYNC_FORMAT: 'এটা SecureVault-এর sync ফাইল নয়।',
  SYNC_OTHER_VAULT: 'এই sync ফাইলে অন্য একটা vault আছে।',
  SYNC_PERMISSION: 'Sync ফাইল খোলার অনুমতি পাওয়া যায়নি।',
  SYNC_UNSUPPORTED: 'এই ব্রাউজারে ফোল্ডার sync চলে না।',
  SYNC_NEEDS_CLICK: 'ব্রাউজার আবার ফোল্ডারটা খোলার অনুমতি চাইছে — “এখনই sync করুন” চাপুন।',
  CLOUD_NOT_CONFIGURED: 'Google Drive এখনো সেট আপ করা হয়নি (lib/cloud/config.js-এ Google client ID লাগবে)।',
  CLOUD_UNSUPPORTED: 'এই ব্রাউজারে cloud sign-in চলে না।',
  CLOUD_NEEDS_SIGNIN: 'Google-এ আবার sign in করতে হবে — “এখনই sync করুন” চাপুন।',
  CLOUD_SIGNIN_CANCELLED: 'Google sign-in বাতিল করা হয়েছে।',
  CLOUD_SIGNIN_FAILED: 'Google sign-in হয়নি। আবার চেষ্টা করুন।',
  CLOUD_SCOPE_MISSING: 'Google Drive-এ লেখার অনুমতি দেওয়া হয়নি। আবার connect করে অনুমতির ঘরে টিক দিন।',
  CLOUD_FORBIDDEN: 'Google Drive অনুমতি দেয়নি (জায়গা ভরে গেছে, বা অ্যাপের অনুমতি তুলে নেওয়া হয়েছে)।',
  CLOUD_OFFLINE: 'ইন্টারনেট নেই — পরে নিজে থেকেই আবার চেষ্টা হবে।',
  CLOUD_BUSY: 'Google Drive এখন ব্যস্ত — একটু পরে নিজে থেকেই আবার চেষ্টা হবে।',
  CLOUD_CONFLICT: 'অন্য কম্পিউটার একই সময়ে লিখছিল — আবার sync করুন।',
  CLOUD_NOT_FOUND: 'ফাইলটা Google Drive-এ পাওয়া যায়নি।',
  CLOUD_NOT_CONNECTED: 'Cloud sync চালু নেই।',
  CLOUD_ERROR: 'Google Drive-এ সমস্যা হয়েছে।',
  FOLDER_GONE: 'Sync ফোল্ডারটা আর পাওয়া যাচ্ছে না (সরানো বা মুছে ফেলা হয়েছে?)। আবার ফোল্ডার বাছুন।',
  FOLDER_FULL: 'ফোল্ডারের ড্রাইভে জায়গা নেই।',
  FOLDER_ERROR: 'ফোল্ডারে লেখা বা পড়া যায়নি।',
  FOLDER_NO_BACKUPS: 'শুধু একটা ফাইল লিংক করা আছে — তারিখওয়ালা ব্যাকআপ রাখতে একটা ফোল্ডার বাছুন।',
  ENTRY_NEEDS_SECRET: '2FA-এর গোপন key সঠিক নয়। সাইটের দেওয়া Base32 key বা otpauth:// লিংক দিন।',
  VAULT_TOO_NEW: 'এই vault SecureVault-এর নতুন কোনো version-এ বানানো। আগে extension আপডেট করুন, তারপর আবার চেষ্টা করুন।',
  VAULT_FORMAT: 'Vault-এর ফরম্যাট চেনা যায়নি।',
  EMERGENCY_PARAMS: 'কোডের সংখ্যা ঠিক নয়: খুলতে কমপক্ষে ২টা কোড লাগবে, আর তা মোট কোডের বেশি হতে পারবে না।',
  EMERGENCY_OFF: 'এই ভল্টে জরুরি অ্যাক্সেস চালু করা নেই।',
  SHARE_FORMAT: 'এটা SecureVault-এর জরুরি কোড মনে হচ্ছে না (SVE-… দিয়ে শুরু হয়)।',
  SHARE_TYPO: 'কোডে টাইপের ভুল আছে। কাগজের সাথে আবার মিলিয়ে দেখুন।',
  SHARE_OTHER_SET: 'এই কোডটা পুরোনো (বা অন্য ভল্টের)। নতুন কোড বানানোর পর আগেরগুলো আর চলে না।',
  SHARE_DUPLICATE: 'একই কোড দুবার লেখা হয়েছে। আলাদা আলাদা মানুষের কোড লাগবে।',
  SHARE_NOT_ENOUGH: 'আরও কোড লাগবে।',
  SHARE_WRONG: 'কোডগুলো দিয়ে ভল্ট খোলা গেল না।',
  ITEM_SHARE_FORMAT: 'এটা SecureVault-এ শেয়ার করা আইটেম নয় (svshare1:… লেখা বা .svshare ফাইল লাগবে)।',
  ITEM_SHARE_EXPIRED: 'এই শেয়ারের মেয়াদ শেষ। যিনি পাঠিয়েছেন তাঁকে আবার পাঠাতে বলুন।',
  WRONG_PASSPHRASE: 'শব্দগুলো মেলেনি। যিনি পাঠিয়েছেন তাঁর কাছ থেকে ৬টা শব্দ আবার মিলিয়ে নিন।',
  INVITE_FORMAT: 'এটা সঠিক আমন্ত্রণ কোড নয় (SVID1:… দিয়ে শুরু হয়)।',
  FAMILY_NO_IDENTITY: 'আগে “আপনার পরিচয়” অংশে আপনার নাম সেভ করুন।',
  FAMILY_NOT_MEMBER: 'আপনি এই পরিবার-ভল্টের সদস্য নন। যিনি ভল্ট বানিয়েছেন তাঁকে আপনার আমন্ত্রণ কোড পাঠান।',
  FAMILY_FORMAT: 'এটা SecureVault-এর পরিবার-ভল্ট ফাইল নয়।',
  FAMILY_KEY_CHANGED: 'পরিবারের চাবি বদলেছে। আগে “এখনই sync করুন” চাপুন, তারপর আবার চেষ্টা করুন।',
  FAMILY_ALREADY_MEMBER: 'ইনি আগে থেকেই সদস্য।',
  FAMILY_FULL: 'একটা পরিবার-ভল্টে ২০ জনের বেশি রাখা যায় না।',
  FAMILY_LAST_MEMBER: 'শেষ সদস্যকে বাদ দেওয়া যায় না।',
  FAMILY_OTHER: 'এই ফাইলটা অন্য পরিবার-ভল্টের।',
  OTP_ENCRYPTED: 'এই export ফাইলটা পাসওয়ার্ড দিয়ে লক করা। অ্যাপ থেকে পাসওয়ার্ড ছাড়া (unencrypted) export করে আবার চেষ্টা করুন।',
};

export function errorText(e) {
  const code = e?.code || e?.message;
  if (code === 'WAIT' || e?.waitMs) {
    const base = code === 'WAIT' ? t('অনেকবার ভুল হয়েছে।') : MESSAGES[code] ? t(MESSAGES[code]) : '';
    return `${base} ${waitText(e.waitMs)}`.trim();
  }
  if (code === 'WRONG_PIN' && e?.triesLeft != null) return `${t(MESSAGES.WRONG_PIN)} ${t('আর {n} বার চেষ্টা করা যাবে।', { n: e.triesLeft })}`;
  return MESSAGES[code] ? t(MESSAGES[code]) : t('সমস্যা হয়েছে ({code})।', { code: code || 'unknown' });
}

export function waitText(ms) {
  return t('{n} সেকেন্ড পর আবার চেষ্টা করুন।', { n: Math.ceil((ms || 0) / 1000) });
}

/** Digits in the UI language (Bengali digits when the UI is Bengali). */
export const toBn = num;

export function formatDate(ms) {
  if (!ms) return '';
  return new Date(ms).toLocaleDateString(locale(), { year: 'numeric', month: 'long', day: 'numeric' });
}

/**
 * Copy to the clipboard. Passwords also ask the service worker to wipe the
 * clipboard after the configured delay (works even after the popup closes).
 */
export async function copyText(text, { secret = false } = {}) {
  await navigator.clipboard.writeText(text);
  if (secret) {
    try { return (await send('clipboardCopied')).seconds; } catch { return null; }
  }
  return null;
}

/** Show a short status message in `el` (class ok / err). */
export function flash(el, text, kind = 'ok', ms = 2500) {
  el.textContent = text;
  el.className = `flash ${kind}`;
  el.setAttribute('role', kind === 'err' ? 'alert' : 'status');
  el.hidden = false;
  clearTimeout(el._t);
  if (ms) el._t = setTimeout(() => { el.hidden = true; }, ms);
}

/** Floating toast at the bottom of the page. */
export function toast(text, kind = 'ok', ms = 2600) {
  let host = $('#toastHost');
  if (!host) {
    host = h('div', { id: 'toastHost', class: 'toast-host', role: 'status', 'aria-live': 'polite' });
    document.body.append(host);
  }
  const box = h('div', { class: `toast ${kind}` }, icon(kind === 'err' ? 'x' : 'check', 16), h('span', {}, text));
  host.append(box);
  setTimeout(() => { box.classList.add('out'); setTimeout(() => box.remove(), 250); }, ms);
}

export function bindReveal(button, input) {
  button.replaceChildren(icon('eye'));
  button.addEventListener('click', () => {
    const hidden = input.type === 'password';
    input.type = hidden ? 'text' : 'password';
    button.replaceChildren(icon(hidden ? 'eyeOff' : 'eye'));
    button.setAttribute('aria-label', hidden ? t('লুকান') : t('দেখুন'));
    button.title = hidden ? t('লুকান') : t('দেখুন');
  });
}

/**
 * A live 2FA code ("123 456") with a shrinking ring, refreshed every second
 * until the element leaves the page. `onCopy(code)` runs when the copy button is pressed.
 */
export function totpView(secret, onCopy) {
  const code = h('span', { class: 'totp-code mono' }, '••• •••');
  const ring = h('span', { class: 'totp-ring', 'aria-hidden': 'true' });
  const secs = h('span', { class: 'totp-secs' });
  let current = '';
  const wrap = h('div', { class: 'totp' }, code, ring, secs,
    iconButton('copy', t('2FA কোড কপি'), () => current && onCopy(current)));
  let started = false;
  async function tick() {
    if (started && !wrap.isConnected) return;
    started = started || wrap.isConnected;
    const r = await totpCode(secret);
    if (!r) { code.textContent = t('সঠিক নয়'); return; }
    current = r.code;
    code.textContent = r.code.length === 6 ? `${r.code.slice(0, 3)} ${r.code.slice(3)}` : r.code;
    ring.style.setProperty('--p', String(Math.round((100 * r.remaining) / r.period)));
    ring.classList.toggle('low', r.remaining <= 5);
    secs.textContent = num(r.remaining);
    setTimeout(tick, 1000 - (Date.now() % 1000) + 20);
  }
  tick();
  return wrap;
}
