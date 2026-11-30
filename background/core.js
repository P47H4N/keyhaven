// Core state of the service worker: settings, storage helpers, the vault session (lock state),
// the one-at-a-time message queue, the brute-force delay, and talking to pages.
// Split out of service-worker.js; see that file for how the pieces fit.
import { decryptJson, encryptJson, fromB64, importDataKey, toB64 } from '../lib/crypto.js';
import { siteKey } from '../lib/domain.js';
import { migrateRecord, needsRewrap } from '../lib/migrate.js';
import { purgeTrash } from '../lib/trash.js';
import { FIELD_TYPES, mainKey } from '../lib/itemtypes.js';
import { AAD, cardBrand, readData, setMasterPassword, writeEntries } from '../lib/vault.js';
import { afterUnlock, forgetSecurityState, refreshBadge } from './health.js';
import { clearClipboard, cloudSoon } from './sync.js';
import { updatePasskeyIndex } from './webauthn.js';

export const DEFAULT_SETTINGS = {
  autoLockMinutes: 5,
  showUsernames: false,
  clipboardSeconds: 30,
  language: 'bn',
  phishWarnings: true,
  signupSuggest: true,
  oldPasswordDays: 365,
  quickUnlockHours: 12,
  otpOffsetSeconds: 0,
  autoBreachCheck: true,
  passkeys: true,
  whatsNew: true, // open the "What's new" page after a feature update
  autoBackupDays: 0, // 0 = off; otherwise save an encrypted backup every N days
  autoBackupTo: 'downloads', // where those go: 'downloads' | 'gdrive' | 'folder' (the page writes folder backups)
  weeklyNudge: false, // a weekly notification when passwords need fixing (optional "notifications" permission)
};
export const PENDING_TTL_MS = 3 * 60 * 1000;
export const AUTOLOCK_ALARM = 'autolock';
export const CLIPBOARD_ALARM = 'clipclear';
export const BACKUP_ALARM = 'autobackup';
export const CLOUD_ALARM = 'cloudsync';
export const CLOUD_SOON_ALARM = 'cloudsoon';
export const AUTO_BACKUPS_KEPT = 5;
export const PIN_ITERATIONS = 300000;
export const PIN_MAX_FAILURES = 5;

// In-memory unlocked state. chrome.storage.session (RAM only, cleared when the
// browser closes, not readable by content scripts) keeps the data key so the
// vault survives the service worker being suspended.
export let session = null; // { key: CryptoKey (non-extractable), entries: [], deleted: [] }

// ---------- small helpers ----------

export class VaultError extends Error {
  constructor(code, extra) { super(code); this.code = code; this.extra = extra; }
}

export const localGet = async (k) => (await chrome.storage.local.get(k))[k];
export const localSet = (k, v) => chrome.storage.local.set({ [k]: v });
export const sessGet = async (k) => (await chrome.storage.session.get(k))[k];
export const sessSet = (k, v) => chrome.storage.session.set({ [k]: v });

export async function getSettings() {
  return { ...DEFAULT_SETTINGS, ...(await localGet('settings')) };
}

export const typeOf = (e) => e.type || 'login';
export const logins = (entries) => entries.filter((e) => typeOf(e) === 'login');
export const otps = (entries) => entries.filter((e) => typeOf(e) === 'otp');

/** What lists may show. Never includes a password, card number, CVV or 2FA secret. */
export function summary(e) {
  const type = typeOf(e);
  const base = {
    id: e.id, type, title: e.title, tags: e.tags || [], favorite: !!e.favorite, updatedAt: e.updatedAt,
    collectionId: e.collectionId || '',
    attachments: (e.attachments || []).length,
  };
  if (type === 'login') {
    return {
      ...base, url: e.url, urls: e.urls || [], username: e.username, site: siteKey(e.url),
      hasTotp: !!e.totp, matchSubdomains: !!e.matchSubdomains, passkeys: (e.passkeys || []).length,
      hasPassword: !!e.password,
    };
  }
  if (type === 'card') {
    const digits = String(e.number || '').replace(/\D/g, '');
    return { ...base, sub: `${e.brand || cardBrand(digits) || 'Card'} •••• ${digits.slice(-4)}`, exp: e.expMonth && e.expYear ? `${e.expMonth}/${String(e.expYear).slice(-2)}` : '' };
  }
  if (type === 'identity') return { ...base, sub: [e.email, e.city].filter(Boolean).join(' · ') };
  if (FIELD_TYPES[type]) return { ...base, sub: FIELD_TYPES[type].sub(e), copyKey: mainKey(e) };
  if (type === 'otp') {
    return {
      ...base, issuer: e.issuer, account: e.account, kind: e.kind, algorithm: e.algorithm, digits: e.digits,
      period: e.period, counter: e.counter, linkedLoginId: e.linkedLoginId || '', domains: e.domains || [],
      order: e.order ?? 0, note: e.note || '', sub: e.account || '',
      recoveryLeft: (e.recoveryCodes || []).filter((c) => !c.used).length, recoveryTotal: (e.recoveryCodes || []).length,
    };
  }
  return { ...base, sub: '' };
}

// ---------- lock state ----------

// Run handlers one at a time so two writes can never interleave.
export let queue = Promise.resolve();
export function serial(fn) {
  const p = queue.then(fn, fn);
  queue = p.catch(() => {});
  return p;
}

export async function startSession(dataKeyRaw, record, { viaMaster = true } = {}) {
  const key = await importDataKey(dataKeyRaw);
  const data = await readData(record, key);
  const extra = viaMaster ? { quickSince: Date.now(), quickFails: 0 } : { quickFails: 0 };
  await chrome.storage.session.set({ dk: toB64(dataKeyRaw), lastActivity: Date.now(), ...extra });
  await chrome.storage.session.remove('qk');
  dataKeyRaw.fill(0);
  session = { key, ...data };
  await chrome.alarms.create(AUTOLOCK_ALARM, { periodInMinutes: 0.5 });
  setTimeout(afterUnlock, 0); // badge + background breach check, outside the message queue
}

export async function quickConfig() {
  return (await localGet('quick')) || {};
}

/**
 * Lock the vault. When a PIN or Windows Hello is set up (and `full` is not asked for),
 * the data key stays in browser RAM (storage.session, cleared when the browser closes)
 * so the PIN / Hello can open the vault again. Otherwise the key is wiped.
 */
export async function lock({ full = false } = {}) {
  session = null;
  forgetSecurityState();
  const dk = await sessGet('dk');
  const q = await quickConfig();
  if (!full && (q.pin || q.hello)) {
    if (dk) await sessSet('qk', dk);
  } else {
    await chrome.storage.session.remove(['qk', 'quickSince']);
  }
  await chrome.storage.session.remove(['dk', 'lastActivity', 'pending', 'helloChallenge']);
  await chrome.alarms.clear(AUTOLOCK_ALARM);
}

/**
 * Panic lock: lock completely (PIN / Windows Hello key wiped too), clear the clipboard,
 * and close every SecureVault tab and window (vault page, passkey window).
 */
export async function panicLock() {
  await lock({ full: true });
  await chrome.alarms.clear(CLIPBOARD_ALARM).catch(() => {});
  await clearClipboard().catch(() => {});
  try {
    const contexts = (await chrome.runtime.getContexts?.({ contextTypes: ['TAB'] })) || [];
    const tabIds = [...new Set(contexts.map((c) => c.tabId).filter((id) => id >= 0))];
    if (tabIds.length) await chrome.tabs.remove(tabIds);
  } catch { /* Firefox has no getContexts: the open pages see the lock on their next request */ }
}

/**
 * After a successful master-password unlock: bring the record to the current format and,
 * when its key wrapping is weaker than today's (PBKDF2, or no AAD), wrap it again with Argon2id.
 */
export async function upgradeRecord(record, raw, password) {
  let out = migrateRecord(record);
  if (needsRewrap(out)) out = await setMasterPassword(out, raw, password);
  if (out !== record) await localSet('vault', out);
  return out;
}

export async function isExpired() {
  const last = await sessGet('lastActivity');
  const { autoLockMinutes } = await getSettings();
  return !last || Date.now() - last > autoLockMinutes * 60 * 1000;
}

/** The unlocked session, or null when locked. */
export async function getSession() {
  const dk = await sessGet('dk');
  if (!dk) { session = null; return null; }
  if (await isExpired()) { await lock(); return null; }
  if (session) return session;
  const record = await localGet('vault');
  if (!record) { await lock({ full: true }); return null; }
  const key = await importDataKey(fromB64(dk));
  session = { key, ...(await readData(record, key)) };
  return session;
}

export async function requireSession() {
  const s = await getSession();
  if (!s) throw new VaultError('LOCKED');
  return s;
}

export const touch = () => chrome.storage.session.set({ lastActivity: Date.now() });

// The trash is encrypted with the vault's data key, under its own storage key.
export async function readTrash(s) {
  const blob = await localGet('trash');
  if (!blob) return [];
  try { return purgeTrash(await decryptJson(s.key, blob, AAD.trash)); } catch { return []; } // another vault's key
}

export async function writeTrash(s, list) {
  if (list.length) await localSet('trash', await encryptJson(s.key, list, AAD.trash));
  else await chrome.storage.local.remove('trash');
}

export async function persistEntries(entries, deleted) {
  const s = await requireSession();
  const record = await localGet('vault');
  const tombs = deleted ?? s.deleted ?? [];
  await localSet('vault', await writeEntries(record, s.key, entries, tombs, s.meta));
  s.entries = entries;
  s.deleted = tombs;
  await localSet('changedAt', Date.now()); // lets an open vault page know a sync is due
  await updatePasskeyIndex(entries);
  cloudSoon();
  setTimeout(refreshBadge, 0);
}

/** Is quick unlock (PIN / Hello) usable right now? */
export async function quickState() {
  const q = await quickConfig();
  const { quickUnlockHours } = await getSettings();
  const qk = await sessGet('qk');
  const since = (await sessGet('quickSince')) || 0;
  const fresh = !!qk && Date.now() - since < quickUnlockHours * 60 * 60 * 1000;
  if (qk && !fresh) await chrome.storage.session.remove(['qk', 'quickSince']);
  return { pin: !!q.pin, hello: !!q.hello, available: fresh && !!(q.pin || q.hello) };
}

export async function quickUnlock() {
  const qk = await sessGet('qk');
  const record = await localGet('vault');
  if (!qk || !record) throw new VaultError('QUICK_UNAVAILABLE');
  await startSession(fromB64(qk), record, { viaMaster: false });
}

export async function quickFailed() {
  const fails = ((await sessGet('quickFails')) || 0) + 1;
  await sessSet('quickFails', fails);
  if (fails >= PIN_MAX_FAILURES) {
    await chrome.storage.session.remove(['qk', 'quickSince']);
    throw new VaultError('QUICK_LOCKED_OUT');
  }
  return PIN_MAX_FAILURES - fails;
}

export async function pinHash(pin, salt, iterations) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, 256));
}

export function sameBytes(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

// ---------- brute-force delay (1, 2, 4, 8 … s, max 5 min); survives restarts ----------

export async function checkLockout() {
  const lo = (await localGet('lockout')) || { failures: 0, nextAllowedAt: 0 };
  const waitMs = lo.nextAllowedAt - Date.now();
  if (waitMs > 0) throw new VaultError('WAIT', { waitMs });
  return lo;
}

export async function withLockout(fn) {
  const lo = await checkLockout();
  try {
    const result = await fn();
    await localSet('lockout', { failures: 0, nextAllowedAt: 0 });
    return result;
  } catch (e) {
    if (e.message === 'WRONG_PASSWORD' || e.message === 'WRONG_RECOVERY') {
      const failures = lo.failures + 1;
      const waitMs = Math.min(2 ** (failures - 1), 300) * 1000;
      await localSet('lockout', { failures, nextAllowedAt: Date.now() + waitMs });
      throw new VaultError(e.message, { waitMs });
    }
    throw e;
  }
}

// ---------- Chrome's own password saving (F5) ----------

export async function chromeSavingState() {
  try {
    const d = await chrome.privacy.services.passwordSavingEnabled.get({});
    return { enabled: d.value, control: d.levelOfControl };
  } catch {
    return { enabled: null, control: 'unknown' };
  }
}

export async function disableChromeSaving() {
  try {
    await chrome.privacy.services.passwordSavingEnabled.set({ value: false });
  } catch { /* controlled by policy: reported through the state below */ }
  return chromeSavingState();
}

// ---------- talking to the page ----------

export async function toTab(tabId, msg) {
  try {
    return await chrome.tabs.sendMessage(tabId, msg, { frameId: 0 });
  } catch {
    // Page was open before the extension was installed: inject the content script once.
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content/guard.js', 'content/content.js'] });
    return chrome.tabs.sendMessage(tabId, msg, { frameId: 0 });
  }
}

export function sendFill(tabId, entry, pageUrl) {
  return toTab(tabId, { type: 'sv:fill', username: entry.username, password: entry.password, site: siteKey(pageUrl) });
}
