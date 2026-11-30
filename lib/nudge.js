// Weekly security nudge: a gentle notification such as "2 leaked passwords, 5 weak" with a
// button straight into the security check. Off by default. Works while the vault is locked,
// so it reads only the counts saved after the last security check (numbers, no secrets).
// Pure logic: no chrome.*.

export const NUDGE_EVERY_MS = 7 * 24 * 60 * 60 * 1000;
export const NUDGE_STALE_MS = 30 * 24 * 60 * 60 * 1000; // counts older than this are not trusted

/** The few numbers kept for the nudge: { at, leaked, weak, reused, old }. */
export function nudgeCounts(report, now = Date.now()) {
  const c = report?.counts || {};
  return {
    at: now,
    leaked: (c.leaked || 0) + (c.hackedAfter || 0),
    weak: c.weak || 0,
    reused: c.reused || 0,
    old: c.old || 0,
  };
}

const TEXT = {
  bn: {
    title: 'Keyhaven: পাসওয়ার্ডগুলো একবার দেখে নিন',
    leaked: '{n}টা ফাঁস হওয়া', weak: '{n}টা দুর্বল', reused: '{n}টা একাধিক সাইটে একই', old: '{n}টা অনেক পুরোনো',
    join: ', ', tail: ' পাসওয়ার্ড আছে। ঠিক করতে কয়েক মিনিট লাগবে।', button: 'এখনই ঠিক করুন',
  },
  en: {
    title: 'Keyhaven: a quick password check-up',
    leaked: '{n} leaked', weak: '{n} weak', reused: '{n} reused', old: '{n} very old',
    join: ', ', tail: ' passwords. Fixing them takes a few minutes.', tailOne: ' password. Fixing it takes a minute.', button: 'Fix now',
  },
};

const BN_DIGITS = '০১২৩৪৫৬৭৮৯';
const digits = (n, lang) => (lang === 'bn' ? String(n).replace(/[0-9]/g, (d) => BN_DIGITS[d]) : String(n));

/**
 * The notification for these counts, or null when there is nothing worth a nudge, the
 * counts are too old to trust, or a nudge was shown less than a week ago.
 */
export function nudgeMessage(counts, { lang = 'en', lastNudgeAt = 0, now = Date.now() } = {}) {
  if (!counts?.at || now - counts.at > NUDGE_STALE_MS) return null;
  if (lastNudgeAt && now - lastNudgeAt < NUDGE_EVERY_MS - 60 * 60 * 1000) return null;
  const T = TEXT[lang] || TEXT.en;
  const kinds = ['leaked', 'weak', 'reused', 'old'].filter((k) => counts[k] > 0);
  const parts = kinds.map((k) => T[k].replace('{n}', digits(counts[k], lang)));
  if (!parts.length) return null;
  const one = kinds.length === 1 && counts[kinds[0]] === 1; // "1 weak password", not "passwords"
  return { title: T.title, message: `${parts.join(T.join)}${(one && T.tailOne) || T.tail}`, button: T.button };
}
