// Release highlights for the "What's new" page, shown once after an update that changes the
// major or minor version (not for bug-fix releases). Full details live in CHANGELOG.md.

export const NOTES = {
  '0.10': {
    date: '2026-11-30',
    bn: [
      'SecureVault এখন Keyhaven: নাম, আইকন আর ফাইলের ধরন (.khvault, .khshare, .khfamily) সব নতুন। আপনার ভল্ট আগের মতোই আছে।',
      'SecureVault 0.9.0 বা তার আগের বানানো ব্যাকআপ, শেয়ার আর ফ্যামিলি ফাইল Keyhaven-এ খোলে না। দরকার হলে Keyhaven থেকে নতুন ব্যাকআপ নিন।',
    ],
    en: [
      'SecureVault is now Keyhaven: new name, icon and file types (.khvault, .khshare, .khfamily). Your vault is unchanged.',
      'Backups, shares and family files made by SecureVault 0.9.0 or earlier do not open in Keyhaven. Make a fresh backup from Keyhaven if you need one.',
    ],
  },
  '0.9': {
    date: '2026-11-30',
    bn: [
      'নতুন ধরনের আইটেম: SSH key, API key, Wi-Fi (ফোনে যোগ দেওয়ার QR সহ), সফটওয়্যার লাইসেন্স, ক্রিপ্টো ওয়ালেট আর ব্যাংক / bKash / Nagad / Rocket। ঠিকানা-পরিচয়ে NID ও পাসপোর্ট নম্বর।',
      'যেকোনো আইটেমে ছোট ফাইল (ID-র ছবি, recovery কোডের PDF) রাখা যায় — ভল্টের ভেতরে encrypted।',
      'পাসওয়ার্ড বদলানোর পেজে নতুন পাসওয়ার্ড দিলে Keyhaven ঠিক লগইনটাই আপডেট করতে চায়। নতুন পাসওয়ার্ড সাইটের নিয়ম মেনে বানায়।',
      'অন্য সাইটের ফ্রেমে থাকা লগইন ফর্মেও (ব্যাংক, পেমেন্ট, SSO) বসানো যায়; সাইট চাইলে passkey লগইন ঘরের তালিকাতেই আসে।',
      '2FA অ্যাকাউন্টে ব্যাকআপ কোড রাখা যায়; চাইলে সপ্তাহে একবার নিরাপত্তা মনে করানো।',
    ],
    en: [
      'New item types: SSH key, API key, Wi-Fi (with a QR code to join from a phone), software licence, crypto wallet, and bank / bKash / Nagad / Rocket. NID and passport numbers on identities.',
      'Any item can keep small files (a photo of an ID, a recovery-codes PDF), encrypted inside the vault.',
      'On a change-password page, Keyhaven offers to update the right login. New passwords follow the site\'s rules.',
      'Login forms inside another site\'s frame (banks, payments, single sign-on) can be filled, and passkeys appear in the login field\'s list when the site asks.',
      'Authenticator accounts can keep their backup codes, and an optional weekly security reminder.',
    ],
  },
  '0.8': {
    date: '2026-11-29',
    bn: [
      'Master password এখন Argon2id দিয়ে সুরক্ষিত: আন্দাজ করে খোলা আগের চেয়ে অনেক কঠিন। পরের unlock-এ নিজে থেকেই হয়ে যায়।',
      'প্রতিটা encrypted অংশ তার কাজের সাথে বাঁধা, তাই কেউ ফাইলের অংশ অদলবদল করে কিছু খুলতে পারবে না।',
      'নতুন সাহায্য পেজ: প্রশ্ন-উত্তর, privacy policy, আর বাগ রিপোর্টের জন্য error log (কোনো গোপন তথ্য থাকে না, কোথাও পাঠানো হয় না)।',
      'popup-এ screen reader ও কীবোর্ড দিয়ে চালানো আরও সহজ।',
    ],
    en: [
      'Your master password is now protected with Argon2id, which makes guessing it far harder. This happens by itself on your next unlock.',
      'Every encrypted part is bound to its purpose, so nobody can swap pieces of a file to open something.',
      'New Help page: FAQ, privacy policy, and an error log for bug reports (it holds no secrets and is never sent anywhere).',
      'The popup works better with screen readers and the keyboard.',
    ],
  },
};

const minor = (v) => String(v || '').split('.').slice(0, 2).join('.');

/** Compare two versions part by part as numbers ("0.10" > "0.9"). */
export function compareVersions(a, b) {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

/**
 * Releases with notes, newest first, split for the page: `fresh` are the ones newer than
 * `previous` up to `current` (just `current` when `previous` is unknown), `older` the rest.
 */
export function releasesFor(current, previous, lang = 'en') {
  const l = lang === 'en' ? 'en' : 'bn';
  const cur = minor(current);
  const prev = previous ? minor(previous) : null;
  const all = Object.keys(NOTES)
    .filter((v) => compareVersions(v, cur) <= 0)
    .sort((a, b) => compareVersions(b, a))
    .map((v) => ({ version: v, date: NOTES[v].date, notes: NOTES[v][l] }));
  const isFresh = (r) => (prev && compareVersions(prev, cur) < 0
    ? compareVersions(r.version, prev) > 0
    : r.version === cur);
  return { fresh: all.filter(isFresh), older: all.filter((r) => !isFresh(r)) };
}

/** True when an update from `previous` to `current` deserves the page (new major/minor with notes). */
export function shouldShowWhatsNew(previous, current) {
  if (!previous || !current) return false;
  return minor(previous) !== minor(current) && Object.hasOwn(NOTES, minor(current));
}

/** Highlights for a version ("0.8.2" → notes of 0.8), or null. */
export function notesFor(version, lang = 'en') {
  const n = NOTES[minor(version)];
  return n ? n[lang === 'en' ? 'en' : 'bn'] : null;
}
