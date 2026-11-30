// Password generator (F10) and a simple strength estimate for the meter (F1).

const SETS = {
  lower: 'abcdefghijkmnopqrstuvwxyz',
  upper: 'ABCDEFGHJKLMNPQRSTUVWXYZ',
  digits: '23456789',
  symbols: '!@#$%^&*()-_=+[]{};:,.?',
};

/** Uniform random integer in [0, max) using rejection sampling. */
function randomInt(max) {
  const limit = Math.floor(0x100000000 / max) * max;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0] < limit) return buf[0] % max;
  }
}

export function generatePassword({ length = 20, lower = true, upper = true, digits = true, symbols = true } = {}) {
  const chosen = Object.entries({ lower, upper, digits, symbols }).filter(([, on]) => on).map(([k]) => SETS[k]);
  if (!chosen.length) chosen.push(SETS.lower);
  const len = Math.max(Math.min(Math.floor(length) || 20, 128), Math.max(chosen.length, 4));
  const all = chosen.join('');
  // One character from every chosen set, the rest from all of them, then shuffle.
  const chars = chosen.map((set) => set[randomInt(set.length)]);
  while (chars.length < len) chars.push(all[randomInt(all.length)]);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

const COMMON = ['password', '123456', 'qwerty', 'abc123', 'iloveyou', 'admin', 'welcome', 'letmein', 'bangladesh', '111111'];

/** Rough strength: { score 0..4, bits }. Not a guarantee, only guidance for the meter. */
export function passwordStrength(pw) {
  if (!pw) return { score: 0, bits: 0 };
  let pool = 0;
  if (/[a-z]/.test(pw)) pool += 26;
  if (/[A-Z]/.test(pw)) pool += 26;
  if (/[0-9]/.test(pw)) pool += 10;
  if (/[^a-zA-Z0-9]/.test(pw)) pool += 33;
  let bits = pw.length * Math.log2(pool || 1);
  const lowerPw = pw.toLowerCase();
  if (COMMON.some((c) => lowerPw.includes(c))) bits *= 0.4;
  if (/(.)\1{2,}/.test(pw)) bits *= 0.8;
  const score = bits < 35 ? 0 : bits < 50 ? 1 : bits < 65 ? 2 : bits < 85 ? 3 : 4;
  return { score, bits: Math.round(bits) };
}

export const STRENGTH_LABELS = ['খুব দুর্বল', 'দুর্বল', 'মোটামুটি', 'ভালো', 'খুব শক্ত'];
