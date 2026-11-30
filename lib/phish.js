// Lookalike-site warning: is the page pretending to be a site the user has a password for?
//   paypa1.com, paypall.com, rnicrosoft.com, paypal.com.evil.net, paypal-secure.com → warn
//   paypal.com, www.paypal.com, paypal.de, mail.google.com (saved google.com) → no warning
import { baseDomain } from './domain.js';

/** @type {[RegExp, string][]} */
const CONFUSABLE = [[/rn/g, 'm'], [/vv/g, 'w'], [/0/g, 'o'], [/1/g, 'l'], [/3/g, 'e'], [/5/g, 's'], [/\$/g, 's'], [/@/g, 'a'], [/i/g, 'l'], [/-/g, '']];

export function skeleton(label) {
  let s = String(label).toLowerCase();
  for (const [re, to] of CONFUSABLE) s = s.replace(re, to);
  return s;
}

export function editDistance(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 3;
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      // transposition ("paypla") counts as one edit
      prev = tmp;
    }
  }
  return row[b.length];
}

const brandOf = (domain) => domain.split('.')[0];

/**
 * @param {string} pageHost  hostname of the page (lowercase)
 * @param {string[]} savedHosts  hosts of the user's saved logins
 * @returns {{ saved: string, reason: string } | null}
 */
export function findLookalike(pageHost, savedHosts) {
  const host = String(pageHost || '').toLowerCase().replace(/^www\./, '');
  if (!host) return null;
  const pageBase = baseDomain(host);
  const saved = [...new Set(savedHosts.filter(Boolean).map((h) => h.toLowerCase().replace(/^www\./, '')))];
  // The page belongs to a site the user already uses: not a lookalike.
  if (saved.some((s) => baseDomain(s) === pageBase)) return null;
  const pageBrand = brandOf(pageBase);
  const subPart = host.slice(0, host.length - pageBase.length);

  for (const s of saved) {
    const base = baseDomain(s);
    const brand = brandOf(base);
    if (brand.length < 4) continue; // "x.com", "bt.com": too short to judge
    if (pageBrand === brand) continue; // same name, other country domain (amazon.de vs amazon.com)
    if (subPart && (subPart.includes(`${base}.`) || subPart.split(/[.-]/).includes(brand))) {
      return { saved: s, reason: 'subdomain' }; // paypal.com.evil.net, paypal.login-check.net
    }
    if (pageBrand.split('-').includes(brand)) return { saved: s, reason: 'hyphen' }; // paypal-secure.com
    if (skeleton(pageBrand) === skeleton(brand)) return { saved: s, reason: 'homoglyph' }; // paypa1, rnicrosoft
    if (brand.length >= 5 && editDistance(pageBrand, brand) === 1) return { saved: s, reason: 'typo' }; // paypall
  }
  return null;
}
