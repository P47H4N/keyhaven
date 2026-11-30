// Breach check against Have I Been Pwned "Pwned Passwords" (k-anonymity).
// Only the first 5 hex characters of each password's SHA-1 hash ever leave the
// browser; the matching against the full hash happens locally. No API key needed.

export const RANGE_URL = 'https://api.pwnedpasswords.com/range/';
const CONCURRENCY = 8;

export async function sha1Hex(text) {
  const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
}

/** "SUFFIX:COUNT" lines → Map(suffix → count). Padding rows (count 0) are dropped. */
export function parseRange(text) {
  const out = new Map();
  for (const line of String(text).split(/\r?\n/)) {
    const [suffix, count] = line.trim().split(':');
    const n = Number(count);
    if (suffix && n > 0) out.set(suffix.toUpperCase(), n);
  }
  return out;
}

/**
 * How many times each password appears in known breaches.
 * @param {string[]} passwords
 * @param {typeof fetch} fetchFn
 * @returns {Promise<Map<string, number>>} password → breach count (0 = not found)
 */
export async function checkPasswords(passwords, fetchFn = fetch) {
  const hashOf = new Map();
  for (const password of new Set(passwords)) if (password) hashOf.set(password, await sha1Hex(password));
  const counts = await checkHashes([...hashOf.values()], fetchFn);
  return new Map([...hashOf].map(([pw, hash]) => [pw, counts.get(hash) || 0]));
}

/**
 * Same as checkPasswords, for full upper-case SHA-1 hex hashes (already computed).
 * Only the first 5 characters of each hash are sent.
 * @returns {Promise<Map<string, number>>} hash → breach count (0 = not found)
 */
export async function checkHashes(hashes, fetchFn = fetch) {
  const byPrefix = new Map(); // prefix → [hash]
  for (const hash of new Set(hashes)) {
    if (!/^[0-9A-F]{40}$/.test(hash)) continue;
    const prefix = hash.slice(0, 5);
    if (!byPrefix.has(prefix)) byPrefix.set(prefix, []);
    byPrefix.get(prefix).push(hash);
  }

  const result = new Map();
  const prefixes = [...byPrefix.keys()];
  let next = 0;
  async function worker() {
    while (next < prefixes.length) {
      const prefix = prefixes[next++];
      const res = await fetchFn(RANGE_URL + prefix, {
        headers: { 'Add-Padding': 'true' }, // hides how many suffixes matched
        cache: 'no-store',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      });
      if (!res.ok) throw new Error(`HTTP_${res.status}`);
      const counts = parseRange(await res.text());
      for (const hash of byPrefix.get(prefix)) result.set(hash, counts.get(hash.slice(5)) || 0);
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, prefixes.length) }, worker));
  return result;
}

// ---------- site breaches (which site, when) ----------
// Public HIBP breach catalog: every known breach with its site, date and what leaked.
// Free, no key; downloaded whole, so nothing about the vault is sent.

export const CATALOG_URL = 'https://haveibeenpwned.com/api/v3/breaches';

const normDomain = (d) => String(d || '').trim().toLowerCase().replace(/^www\./, '');

/** Keep only what the UI needs; drop fake / spam-list entries. */
export function slimCatalog(raw) {
  if (!Array.isArray(raw)) throw new Error('CATALOG_FORMAT');
  return raw
    .filter((b) => b && b.Domain && !b.IsFabricated && !b.IsSpamList)
    .map((b) => ({
      name: b.Name,
      title: b.Title || b.Name,
      domain: normDomain(b.Domain),
      breachDate: b.BreachDate || null,
      addedDate: b.AddedDate || null,
      pwnCount: Number(b.PwnCount) || 0,
      dataClasses: Array.isArray(b.DataClasses) ? b.DataClasses.slice(0, 12) : [],
      verified: !!b.IsVerified,
    }));
}

/** Breaches of this site (or a parent domain, e.g. mail.yahoo.com → yahoo.com), newest first. */
export function breachesForSite(site, catalog) {
  const s = normDomain(site);
  if (!s) return [];
  return catalog
    .filter((b) => s === b.domain || s.endsWith(`.${b.domain}`))
    .sort((a, b) => String(b.breachDate).localeCompare(String(a.breachDate)));
}
