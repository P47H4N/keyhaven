// Security check engine: every risk of every login in one pass, a weighted score,
// and the groups (same / similar passwords). Pure logic: no chrome.* calls, unit-testable.
//
// Input items carry the password only inside the service worker; the report that
// leaves it holds summaries, risk kinds and counts — never a password or a hash.

import { passwordStrength } from './generator.js';
import { hostOf, siteKey, baseDomain } from './domain.js';

/** Risk kind → severity. "info" never lowers the score. */
export const RISKS = {
  leaked: 'critical',      // the password is in a known breach list (HIBP Pwned Passwords)
  hackedAfter: 'critical', // the site was hacked after this password was set
  weak: 'high',
  reused: 'high',
  similar: 'medium',       // almost the same as another password (Summer2023 / Summer2024)
  insecure: 'medium',      // the login page is plain http://
  old: 'medium',
  no2fa: 'low',            // the site offers 2FA, but none is saved here
  duplicate: 'low',        // two items for the same site and username
  hackedBefore: 'info',    // the site was hacked, but before this password was set
};
export const RISK_KINDS = Object.keys(RISKS);
export const SEV_RANK = { critical: 4, high: 3, medium: 2, low: 1, info: 0 };
export const WEIGHT = { critical: 15, high: 8, medium: 3, low: 1, info: 0 };
const MAX_PENALTY = 15;

// Sites known to offer 2FA codes (TOTP). Base domains only; a small built-in list
// (from 2fa.directory) so nothing about the vault has to be looked up online.
export const TWO_FA_SITES = new Set([
  'google.com', 'gmail.com', 'youtube.com', 'microsoft.com', 'live.com', 'outlook.com', 'hotmail.com', 'office.com',
  'apple.com', 'icloud.com', 'facebook.com', 'instagram.com', 'whatsapp.com', 'messenger.com', 'x.com', 'twitter.com',
  'linkedin.com', 'github.com', 'gitlab.com', 'bitbucket.org', 'amazon.com', 'aws.amazon.com', 'paypal.com', 'stripe.com',
  'dropbox.com', 'box.com', 'slack.com', 'discord.com', 'reddit.com', 'twitch.tv', 'tiktok.com', 'snapchat.com',
  'pinterest.com', 'tumblr.com', 'yahoo.com', 'proton.me', 'protonmail.com', 'zoho.com', 'fastmail.com', 'mail.ru',
  'yandex.com', 'cloudflare.com', 'digitalocean.com', 'heroku.com', 'vercel.com', 'netlify.com', 'godaddy.com',
  'namecheap.com', 'wordpress.com', 'shopify.com', 'ebay.com', 'etsy.com', 'aliexpress.com', 'alibaba.com',
  'binance.com', 'coinbase.com', 'kraken.com', 'bybit.com', 'okx.com', 'kucoin.com', 'wise.com', 'revolut.com',
  'payoneer.com', 'skrill.com', 'upwork.com', 'fiverr.com', 'freelancer.com', 'steampowered.com', 'epicgames.com',
  'ea.com', 'ubisoft.com', 'battle.net', 'playstation.com', 'xbox.com', 'nintendo.com', 'adobe.com', 'canva.com',
  'figma.com', 'notion.so', 'atlassian.com', 'trello.com', 'asana.com', 'zoom.us', 'salesforce.com', 'hubspot.com',
  'mailchimp.com', 'openai.com', 'anthropic.com', 'claude.ai', 'npmjs.com', 'docker.com', 'hostinger.com',
  'bluehost.com', 'ovh.com', 'hetzner.com', 'linode.com', 'vultr.com', 'tradingview.com', 'robinhood.com',
  'bkash.com', 'nagad.com.bd', 'daraz.com.bd', 'evernote.com', 'lastpass.com', 'bitwarden.com', '1password.com',
]);

// Accounts that matter most (email, money, identity): their passwords age twice as fast.
export const IMPORTANT_SITES = new Set([
  'google.com', 'gmail.com', 'microsoft.com', 'live.com', 'outlook.com', 'hotmail.com', 'apple.com', 'icloud.com',
  'yahoo.com', 'proton.me', 'protonmail.com', 'zoho.com', 'fastmail.com', 'paypal.com', 'stripe.com', 'wise.com',
  'revolut.com', 'payoneer.com', 'skrill.com', 'binance.com', 'coinbase.com', 'kraken.com', 'bkash.com',
  'nagad.com.bd', 'facebook.com', 'amazon.com', 'github.com',
]);

const DAY = 24 * 60 * 60 * 1000;

/** A plain http:// address that is not this computer or a home network. */
export function isInsecureUrl(url) {
  if (!/^\s*http:\/\//i.test(String(url || ''))) return false;
  const host = hostOf(url);
  if (!host) return false;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.test')) return false;
  if (/^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1\]?$)/.test(host)) return false;
  return true;
}

/**
 * Key that makes near-identical passwords collide: letters only, lower-case.
 * "Summer2023!" and "summer2024" → "summer". Too short (under 4 letters) → null.
 */
export function similarKey(pw) {
  const letters = String(pw || '').toLowerCase().replace(/[^a-zÀ-￿]/g, '');
  return letters.length >= 4 ? letters : null;
}

/** Index the breach catalog by domain for fast lookups. */
export function indexCatalog(catalog) {
  const byDomain = new Map();
  for (const b of catalog || []) {
    if (!b?.domain) continue;
    if (!byDomain.has(b.domain)) byDomain.set(b.domain, []);
    byDomain.get(b.domain).push(b);
  }
  return byDomain;
}

/** Breaches of a site or any parent domain, newest first. */
function siteBreaches(site, byDomain) {
  if (!site || !byDomain?.size) return [];
  const labels = site.split('.');
  const out = [];
  for (let i = 0; i < labels.length - 1; i++) {
    const found = byDomain.get(labels.slice(i).join('.'));
    if (found) out.push(...found);
  }
  return out.sort((a, b) => String(b.breachDate).localeCompare(String(a.breachDate)));
}

export function gradeOf(score) {
  return score >= 90 ? 'A' : score >= 80 ? 'B' : score >= 65 ? 'C' : score >= 50 ? 'D' : 'F';
}

/**
 * Build the security report.
 * @param {object} p
 * @param {Array<{id,password,url,username,title?,totp,pwChangedAt,createdAt,healthIgnore,summary}>} p.items  logins
 * @param {Map<string,number>|null} p.leakCounts  login id → times seen in breaches (null = not checked yet)
 * @param {Array} [p.catalog]   slim HIBP breach catalog (or empty)
 * @param {Set<string>} [p.twoFaIds]  ids of logins that have a 2FA code saved (in the login or an authenticator account)
 * @param {number} p.oldPasswordDays
 * @param {number} [p.now]
 */
export function buildReport({ items, leakCounts = null, catalog = [], twoFaIds = new Set(), oldPasswordDays = 365, now = Date.now() }) {
  const byDomain = indexCatalog(catalog);
  const risks = new Map(items.map((e) => [e.id, []]));
  const add = (id, kind, detail = {}) => risks.get(id).push({ kind, sev: RISKS[kind], ...detail });

  // Same password, similar passwords, duplicate items.
  const byPassword = new Map();
  const bySimilar = new Map();
  const byLogin = new Map();
  for (const e of items) {
    if (!byPassword.has(e.password)) byPassword.set(e.password, []);
    byPassword.get(e.password).push(e.id);
    const sk = similarKey(e.password);
    if (sk) {
      if (!bySimilar.has(sk)) bySimilar.set(sk, new Map());
      const m = bySimilar.get(sk);
      if (!m.has(e.password)) m.set(e.password, []);
      m.get(e.password).push(e.id);
    }
    const site = siteKey(e.url) || String(e.title || '').toLowerCase();
    const dupKey = `${site}\u0000${String(e.username || '').toLowerCase()}`;
    if (!byLogin.has(dupKey)) byLogin.set(dupKey, []);
    byLogin.get(dupKey).push(e.id);
  }
  const reusedGroups = [...byPassword.values()].filter((g) => g.length > 1).sort((a, b) => b.length - a.length);
  reusedGroups.forEach((g, i) => g.forEach((id) => add(id, 'reused', { group: i, others: g.length - 1 })));
  // Similar: two or more *different* passwords that share a key.
  const similarGroups = [...bySimilar.values()].filter((m) => m.size > 1).map((m) => [...m.values()].flat());
  similarGroups.forEach((g, i) => g.forEach((id) => add(id, 'similar', { group: i, others: g.length - 1 })));
  for (const g of byLogin.values()) if (g.length > 1) g.forEach((id) => add(id, 'duplicate', { others: g.length - 1 }));

  for (const e of items) {
    const { score } = passwordStrength(e.password);
    if (score <= 1) add(e.id, 'weak', { score });

    const count = leakCounts?.get(e.id) || 0;
    if (count > 0) add(e.id, 'leaked', { count });

    const changedAt = e.pwChangedAt || e.createdAt || 0;
    const site = siteKey(e.url);
    const base = site ? baseDomain(site) : '';
    const sb = siteBreaches(site, byDomain);
    if (sb.length) {
      const after = sb.filter((b) => b.breachDate && Date.parse(b.breachDate) >= changedAt - DAY);
      add(e.id, after.length ? 'hackedAfter' : 'hackedBefore', { breaches: sb.slice(0, 5), latest: sb[0].breachDate });
    }

    if (isInsecureUrl(e.url)) add(e.id, 'insecure');

    const days = IMPORTANT_SITES.has(base) ? Math.max(30, Math.round(oldPasswordDays / 2)) : oldPasswordDays;
    if (changedAt && changedAt < now - days * DAY) add(e.id, 'old', { changedAt, days });

    if (TWO_FA_SITES.has(base) && !e.totp && !twoFaIds.has(e.id)) add(e.id, 'no2fa');
  }

  // Score: each login costs its worst risk plus a little for every other one (capped).
  let penalty = 0;
  const counts = Object.fromEntries([...RISK_KINDS, 'critical', 'high', 'medium', 'low'].map((k) => [k, 0]));
  const out = [];
  for (const e of items) {
    const ignore = new Set(e.healthIgnore || []);
    const list = risks.get(e.id)
      .map((r) => ({ ...r, ignored: ignore.has(r.kind) }))
      .sort((a, b) => SEV_RANK[b.sev] - SEV_RANK[a.sev]);
    if (!list.length) continue;
    const active = list.filter((r) => !r.ignored && r.sev !== 'info');
    const weights = active.map((r) => WEIGHT[r.sev]);
    const p = weights.length ? Math.min(MAX_PENALTY, weights[0] + 0.25 * weights.slice(1).reduce((s, w) => s + w, 0)) : 0;
    penalty += p;
    for (const r of active) counts[r.kind]++;
    const sev = active[0]?.sev || null;
    if (sev) counts[sev]++;
    out.push({ ...e.summary, risks: list, sev, penalty: p });
  }
  out.sort((a, b) => b.penalty - a.penalty || (SEV_RANK[b.sev] ?? -1) - (SEV_RANK[a.sev] ?? -1)
    || String(a.title || a.site || '').localeCompare(String(b.title || b.site || '')));

  const total = items.length;
  const score = total ? Math.max(0, Math.round(100 - (100 * penalty) / (total * 12))) : 100;
  return {
    total,
    score,
    grade: gradeOf(score),
    counts,
    atRisk: out.filter((x) => x.sev).length,
    items: out,
    groups: { reused: reusedGroups, similar: similarGroups },
    oldPasswordDays,
  };
}

/** Keep one score per day (the latest), at most `max` days. */
export function pushHistory(history, score, now = Date.now(), max = 60) {
  const day = new Date(now).toISOString().slice(0, 10);
  const list = (Array.isArray(history) ? history : []).filter((x) => x && x.day !== day);
  list.push({ day, score });
  return list.slice(-max);
}

/** Score change against the last different day (null when there is none). */
export function trendOf(history) {
  if (!Array.isArray(history) || history.length < 2) return null;
  return history[history.length - 1].score - history[history.length - 2].score;
}

/** Where a site lets you change your password (RFC 8615 well-known URL). */
export function changePasswordUrl(url) {
  const host = hostOf(url);
  if (!host) return null;
  return `https://${host}/.well-known/change-password`;
}
