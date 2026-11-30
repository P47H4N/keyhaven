// Security check: HIBP breach catalog and breach cache, the report, and the toolbar badge.
// Split out of service-worker.js; see that file for how the pieces fit.
import { CATALOG_URL, checkHashes, sha1Hex, slimCatalog } from '../lib/breach.js';
import { decryptJson, encryptJson } from '../lib/crypto.js';
import { siteKey } from '../lib/domain.js';
import { nudgeCounts, nudgeMessage } from '../lib/nudge.js';
import { buildReport, pushHistory, trendOf } from '../lib/security.js';
import { AAD } from '../lib/vault.js';
import { VaultError, getSession, getSettings, localGet, localSet, logins, otps, requireSession, summary } from './core.js';
import { cloudSoon } from './sync.js';

// ---------- HIBP breach catalog, cached for a day ----------

export const CATALOG_TTL_MS = 24 * 60 * 60 * 1000;
export let catalogMemo = null; // { at, list } — the stored copy, read once per worker start

export async function storedCatalog() {
  if (!catalogMemo) catalogMemo = (await localGet('breachCatalog')) || { at: 0, list: [] };
  return catalogMemo;
}

export async function getBreachCatalog(fetchFn) {
  const cached = await storedCatalog();
  if (cached.list.length && Date.now() - cached.at < CATALOG_TTL_MS) return cached;
  try {
    const res = await fetchFn(CATALOG_URL, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!res.ok) throw new Error(`HTTP_${res.status}`);
    const fresh = { at: Date.now(), list: slimCatalog(await res.json()) };
    await localSet('breachCatalog', fresh);
    catalogMemo = fresh;
    return fresh;
  } catch (e) {
    if (cached.list.length) return cached; // offline: an older copy is better than nothing
    throw e;
  }
}

// ---------- security check: report cache, breach cache, toolbar badge ----------
//
// The report is rebuilt only when the vault, the breach results or the settings change,
// so the page opens instantly. Breach results (SHA-1 of each password → times seen) are
// kept encrypted with the vault key and refreshed in the background once a day.

export const BREACH_TTL_MS = 24 * 60 * 60 * 1000;
export const BREACH_RETRY_MS = 10 * 60 * 1000;
export const hashMemo = new Map(); // password → SHA-1 hex, for this unlock only
export let reportCache = null;     // { entries, key, report }
export let breachRun = null;       // the running refresh (one at a time)
export let breachError = null;     // { code, at } of the last failed refresh
export let breachVersion = 0;      // goes up whenever stored breach results change

/** Forget the last breach-check failure (before a manual re-run). */
export function clearBreachError() {
  breachError = null;
}

export function forgetSecurityState() {
  hashMemo.clear();
  reportCache = null;
  breachError = null;
  chrome.action?.setBadgeText({ text: '' }).catch(() => {});
}

export async function hashFor(pw) {
  let hash = hashMemo.get(pw);
  if (!hash) { hash = await sha1Hex(pw); hashMemo.set(pw, hash); }
  return hash;
}

export async function loadBreachCache(s) {
  if (s.breach !== undefined) return s.breach;
  const box = await localGet('breachCache');
  let v = null;
  if (box) { try { v = await decryptJson(s.key, box, AAD.breach); } catch { v = null; } }
  s.breach = v && typeof v.counts === 'object' ? v : null;
  return s.breach;
}

/** Logins that have a 2FA code: in the login itself, or a linked / same-site authenticator account. */
export function twoFaIdsOf(entries) {
  const items = logins(entries);
  const ids = new Set(items.filter((e) => e.totp).map((e) => e.id));
  for (const o of otps(entries)) {
    if (o.linkedLoginId) ids.add(o.linkedLoginId);
    const domains = (o.domains || []).map((d) => d.toLowerCase());
    const issuer = String(o.issuer || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    for (const e of items) {
      const site = siteKey(e.url);
      if (!site) continue;
      if (domains.some((d) => site === d || site.endsWith(`.${d}`))) ids.add(e.id);
      else if (issuer.length >= 3 && site.split('.').slice(-2, -1)[0] === issuer) ids.add(e.id);
    }
  }
  return ids;
}

export async function computeReport(s) {
  const settings = await getSettings();
  const breach = await loadBreachCache(s);
  const cat = await storedCatalog();
  const key = [settings.oldPasswordDays, breachVersion, breach ? 1 : 0, cat.at].join('|');
  if (reportCache && reportCache.entries === s.entries && reportCache.key === key) return reportCache.report;

  const items = logins(s.entries).filter((e) => e.password); // passkey-only logins have no password to check
  let leakCounts = null;
  let unchecked = items.length;
  if (breach) {
    leakCounts = new Map();
    unchecked = 0;
    for (const e of items) {
      const c = breach.counts[await hashFor(e.password)];
      if (c === undefined) unchecked++;
      else if (c > 0) leakCounts.set(e.id, c);
    }
  }
  const report = buildReport({
    items: items.map((e) => ({
      id: e.id, password: e.password, url: e.url, title: e.title, username: e.username, totp: e.totp,
      pwChangedAt: e.pwChangedAt, createdAt: e.createdAt, healthIgnore: e.healthIgnore, summary: summary(e),
    })),
    leakCounts,
    catalog: cat.list,
    twoFaIds: twoFaIdsOf(s.entries),
    oldPasswordDays: settings.oldPasswordDays,
  });
  report.breachUnchecked = unchecked;
  report.breachCheckedAt = breach?.at || null;
  report.catalogAt = cat.at || null;
  report.catalogSize = cat.list.length;

  if (items.length) {
    const history = pushHistory(await localGet('healthHistory'), report.score);
    await localSet('healthHistory', history);
    await localSet('nudgeCounts', nudgeCounts(report)); // numbers only, for the weekly nudge while locked
    report.history = history;
  } else report.history = [];
  report.trend = trendOf(report.history);
  reportCache = { entries: s.entries, key, report };
  return report;
}

export async function refreshBadge() {
  try {
    const s = await getSession();
    if (!s) { await chrome.action.setBadgeText({ text: '' }); return; }
    const n = (await computeReport(s)).counts.critical;
    await chrome.action.setBadgeBackgroundColor({ color: '#b23a2e' });
    if (chrome.action.setBadgeTextColor) await chrome.action.setBadgeTextColor({ color: '#ffffff' });
    await chrome.action.setBadgeText({ text: n ? (n > 99 ? '99+' : String(n)) : '' });
  } catch { /* locked meanwhile, or no action API */ }
}

/** Start the daily breach refresh when it is due (and allowed in settings). */
export async function maybeAutoBreach(s, report) {
  if (breachRun || !report.total) return;
  if (!(await getSettings()).autoBreachCheck) return;
  if (breachError && Date.now() - breachError.at < BREACH_RETRY_MS) return;
  const breach = await loadBreachCache(s);
  const stale = !breach || Date.now() - breach.at > BREACH_TTL_MS;
  if (stale) startBreachRefresh({ full: true });
  else if (report.breachUnchecked) startBreachRefresh({ full: false });
}

/**
 * Check passwords against HIBP (k-anonymity: 5 hex characters of each SHA-1 leave the browser)
 * and refresh the public catalog of hacked sites. Runs outside the message queue.
 * full = every password; otherwise only the ones not checked yet (new or changed).
 */
export function startBreachRefresh({ full = true } = {}) {
  if (breachRun) return breachRun;
  breachRun = (async () => {
    const s = await requireSession();
    const prev = await loadBreachCache(s);
    const hashes = await Promise.all(logins(s.entries).filter((e) => e.password).map((e) => hashFor(e.password)));
    const fresh = full || !prev;
    const todo = fresh ? hashes : hashes.filter((h) => !(h in prev.counts));
    const timedFetch = (url, opts) => fetch(url, { ...opts, signal: AbortSignal.timeout(20000) });
    const [pw, cat] = await Promise.allSettled([checkHashes(todo, timedFetch), getBreachCatalog(timedFetch)]);
    if (pw.status === 'rejected' && cat.status === 'rejected') throw new VaultError('NETWORK');
    if (pw.status === 'fulfilled') {
      const keep = new Set(hashes);
      const counts = {};
      if (!fresh) for (const [h, c] of Object.entries(prev.counts)) if (keep.has(h)) counts[h] = c;
      for (const [h, c] of pw.value) counts[h] = c;
      const now = await getSession();
      if (now) {
        now.breach = { at: fresh ? Date.now() : prev.at, counts };
        breachVersion++;
        await localSet('breachCache', await encryptJson(now.key, now.breach, AAD.breach));
      }
    }
    breachError = pw.status === 'rejected' ? { code: 'NETWORK', at: Date.now() } : null;
    await refreshBadge();
  })()
    .catch((e) => { breachError = { code: e.code || 'NETWORK', at: Date.now() }; })
    .finally(() => { breachRun = null; });
  return breachRun;
}

export async function afterUnlock() {
  try {
    const s = await getSession();
    if (!s) return;
    cloudSoon(); // bring in what other computers changed while this one was locked
    const report = await computeReport(s);
    await refreshBadge();
    await maybeAutoBreach(s, report);
  } catch { /* locked again */ }
}

// ---------- weekly security nudge (off by default; needs the optional "notifications" permission) ----------

export const NUDGE_ALARM = 'nudge';
export const NUDGE_NOTIFICATION = 'kh-nudge';

export async function scheduleNudge() {
  const { weeklyNudge } = await getSettings();
  if (!weeklyNudge) { await chrome.alarms.clear(NUDGE_ALARM); return; }
  if (!(await chrome.alarms.get(NUDGE_ALARM))) await chrome.alarms.create(NUDGE_ALARM, { delayInMinutes: 60, periodInMinutes: 12 * 60 });
}

/** Show the nudge when it is due and there is something to fix. Returns whether it was shown. */
export async function runNudge({ now = Date.now() } = {}) {
  const { weeklyNudge, language } = await getSettings();
  if (!weeklyNudge || !chrome.notifications) return false;
  const msg = nudgeMessage(await localGet('nudgeCounts'), { lang: language, lastNudgeAt: (await localGet('lastNudgeAt')) || 0, now });
  if (!msg) return false;
  await chrome.notifications.create(NUDGE_NOTIFICATION, {
    type: 'basic', iconUrl: chrome.runtime.getURL('icons/icon128.png'), title: msg.title, message: msg.message,
    buttons: [{ title: msg.button }], priority: 0,
  });
  await localSet('lastNudgeAt', now);
  return true;
}

export function openSecurityCheck() {
  chrome.notifications?.clear(NUDGE_NOTIFICATION);
  return chrome.tabs.create({ url: chrome.runtime.getURL('options/options.html#health') });
}
