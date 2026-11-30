// Site matching for autofill. Default rule (PRD F8): exact host match only, HTTPS only.
// "www." is treated as the same site. An entry may opt in to its subdomains
// (saved "google.com" → also "mail.google.com"), and may carry extra addresses.

export function hostOf(url) {
  if (!url) return null;
  let text = String(url).trim();
  if (!/^[a-z][a-z0-9+.-]*:/i.test(text)) text = 'https://' + text; // "paypal.com" typed by the user
  try {
    const u = new URL(text);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return u.hostname.toLowerCase() || null;
  } catch {
    return null;
  }
}

export function siteKey(url) {
  const h = hostOf(url);
  return h ? h.replace(/^www\./, '') : null;
}

// Suffixes under which unrelated people own the names (a small list instead of the full
// Public Suffix List). A saved host equal to one of these never matches its subdomains.
const SHARED_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'me.uk', 'com.bd', 'net.bd', 'org.bd', 'gov.bd', 'edu.bd', 'ac.bd',
  'co.in', 'net.in', 'org.in', 'gov.in', 'com.au', 'net.au', 'org.au', 'co.jp', 'ne.jp', 'com.br', 'co.nz',
  'com.cn', 'com.sg', 'com.my', 'com.pk', 'co.za', 'com.tr', 'com.mx', 'co.kr', 'com.hk', 'com.tw', 'co.id',
  'com.np', 'com.lk', 'com.sa', 'com.eg', 'com.ng', 'co.ke', 'com.ar', 'com.vn', 'com.ph',
  'github.io', 'gitlab.io', 'blogspot.com', 'appspot.com', 'herokuapp.com', 'vercel.app', 'netlify.app',
  'pages.dev', 'workers.dev', 'web.app', 'firebaseapp.com', 'azurewebsites.net', 'cloudfront.net',
  's3.amazonaws.com', 'wordpress.com', 'myshopify.com', 'glitch.me', 'repl.co', 'onrender.com', 'fly.dev',
]);

/** Is this a suffix under which unrelated people own names ("co.uk", "github.io")? */
export const isSharedSuffix = (host) => SHARED_SUFFIXES.has(String(host || '').toLowerCase());

/** Approximate registrable domain: "mail.google.com" → "google.com", "x.bbc.co.uk" → "bbc.co.uk". */
export function baseDomain(host) {
  const labels = String(host || '').toLowerCase().replace(/^www\./, '').split('.').filter(Boolean);
  if (labels.length <= 2) return labels.join('.');
  for (let n = 3; n >= 2; n--) {
    const suffix = labels.slice(-n).join('.');
    if (SHARED_SUFFIXES.has(suffix)) return labels.slice(-(n + 1)).join('.');
  }
  return labels.slice(-2).join('.');
}

function pageHostOf(pageUrl) {
  let page;
  try { page = new URL(pageUrl); } catch { return null; }
  if (page.protocol !== 'https:') return null;
  return page.hostname.toLowerCase().replace(/^www\./, '');
}

/** May a saved address's password be filled into the page at pageUrl? */
export function isFillAllowed(entryUrl, pageUrl, { subdomains = false } = {}) {
  const pageHost = pageHostOf(pageUrl);
  const entryKey = siteKey(entryUrl);
  if (!pageHost || !entryKey) return false;
  if (entryKey === pageHost) return true;
  if (!subdomains) return false;
  // Opted in: the page must be a subdomain of the saved host itself (never of a bare TLD or shared suffix).
  if (!entryKey.includes('.') || SHARED_SUFFIXES.has(entryKey)) return false;
  return pageHost.endsWith(`.${entryKey}`);
}

/** All addresses of an entry: the main one plus any extra ones. */
export function entryUrls(e) {
  return [e?.url, ...(Array.isArray(e?.urls) ? e.urls : [])].filter((u) => typeof u === 'string' && u.trim());
}

/** Is this login entry allowed on the page? (cards, notes and identities never match a page) */
export function entryMatchesPage(e, pageUrl) {
  if ((e?.type || 'login') !== 'login') return false;
  return entryUrls(e).some((u) => isFillAllowed(u, pageUrl, { subdomains: !!e.matchSubdomains }));
}
