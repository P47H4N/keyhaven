// Authenticator (2FA) accounts kept as vault items.
// Split out of service-worker.js; see that file for how the pieces fit.
import { entryMatchesPage, isFillAllowed } from '../lib/domain.js';
import { otpCodes, parseOtpUri } from '../lib/otp.js';
import { totpCode } from '../lib/totp.js';
import { VaultError, getSettings, logins, otps, persistEntries, requireSession, typeOf } from './core.js';

// ---------- authenticator (2FA) accounts ----------

export function byOtpOrder(a, b) {
  if (!!b.favorite - !!a.favorite) return !!b.favorite - !!a.favorite;
  return (a.order ?? 0) - (b.order ?? 0) || (a.title || '').localeCompare(b.title || '');
}

/** May this authenticator account's code be offered on the page? */
export function otpMatchesPage(e, pageUrl, entries) {
  if ((e.domains || []).some((d) => isFillAllowed(d, pageUrl, { subdomains: true }))) return true;
  const linked = e.linkedLoginId && entries.find((x) => x.id === e.linkedLoginId);
  return !!linked && entryMatchesPage(linked, pageUrl);
}

/** Everything with a 2FA code for this page: logins with a secret and authenticator accounts (no duplicates). */
export function codesForPage(entries, pageUrl) {
  const seen = new Set();
  const out = [];
  for (const e of otps(entries)) {
    if (!otpMatchesPage(e, pageUrl, entries)) continue;
    seen.add(e.secret);
    out.push(e);
  }
  for (const e of logins(entries)) {
    if (!e.totp || !entryMatchesPage(e, pageUrl)) continue;
    const p = parseOtpUri(e.totp);
    if (p && seen.has(p.secret)) continue;
    out.push(e);
  }
  return out;
}

/**
 * The code to fill for an entry (a login's 2FA secret or an authenticator account).
 * HOTP codes use up their counter, so the counter is moved on and saved.
 */
export async function fillCodeFor(e) {
  if (typeOf(e) !== 'otp') {
    const r = await totpCode(e.totp);
    if (!r) throw new VaultError('TOTP_FORMAT');
    return r.code;
  }
  if (e.kind === 'hotp') return hotpNext(e.id);
  const r = await otpCodes(e, Date.now() + (await getSettings()).otpOffsetSeconds * 1000);
  if (!r) throw new VaultError('TOTP_FORMAT');
  return r.code;
}

/** HOTP: the code for the stored counter; the counter then moves on (each code is used once). */
export async function hotpNext(id) {
  const s = await requireSession();
  const e = s.entries.find((x) => x.id === id && typeOf(x) === 'otp');
  if (!e || e.kind !== 'hotp') throw new VaultError('NOT_FOUND');
  const r = await otpCodes(e);
  if (!r) throw new VaultError('TOTP_FORMAT');
  const updated = { ...e, counter: e.counter + 1, updatedAt: Date.now() };
  await persistEntries(s.entries.map((x) => (x.id === id ? updated : x)));
  return r.code;
}

export function byTitle(a, b) {
  if (!!b.favorite - !!a.favorite) return !!b.favorite - !!a.favorite;
  return (a.title || a.site || '').localeCompare(b.title || b.site || '');
}
