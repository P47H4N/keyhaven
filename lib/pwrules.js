// Site password rules, so a suggested password is accepted the first time.
// Sources, strongest first: the field's `passwordrules` attribute (the format Apple's
// Password Manager Resources project defined), a small built-in list of sites that need it,
// and the field's own minlength / maxlength. Pure logic: no DOM, no chrome.*.
//
//   passwordrules="minlength: 8; maxlength: 16; required: lower; required: upper;
//                  required: digit; required: [-_.]; allowed: [@]; max-consecutive: 2"
//
// `required: a, b` means at least one character from a OR b. `allowed` adds characters
// that may appear. Without any allowed/required class, all four sets are used.

import { generatePassword } from './generator.js';

const CLASSES = {
  lower: 'abcdefghijkmnopqrstuvwxyz',
  upper: 'ABCDEFGHJKLMNPQRSTUVWXYZ',
  digit: '23456789',
  special: '-~!@#$%^&*_+=`|(){}[:;"\'<>,.?] ',
};
const PRINTABLE_SPECIAL = '-~!@#$%^&*_+=`|(){}[]:;"\'<>,.?/\\';
// Special characters we pick from when "special" is allowed (no space, quote or backslash:
// they break too many forms and command lines).
const SAFE_SPECIAL = '!@#$%^&*()-_=+[]{};:,.?';

/**
 * Sites whose forms reject our default password, by registrable host. Keep this short and
 * only add a site after checking its form; anything here overrides the default 20 characters.
 */
export const SITE_QUIRKS = {
  // example: 'bank.example': 'minlength: 8; maxlength: 16; required: lower; required: upper; required: digit; allowed: [-_]',
};

function parseClass(text) {
  const t = text.trim();
  if (t.startsWith('[') && t.endsWith(']')) {
    // Custom class: literal characters; "]" and "-" may only come first / last, as in Apple's format.
    return [...new Set(t.slice(1, -1).replace(/[^\x21-\x7e ]/g, ''))].join('');
  }
  const name = t.toLowerCase();
  if (name === 'ascii-printable' || name === 'unicode') return CLASSES.lower + CLASSES.upper + CLASSES.digit + PRINTABLE_SPECIAL;
  return CLASSES[name] ?? '';
}

/**
 * @param {string} text  the passwordrules value
 * @returns {{ minLength?: number, maxLength?: number, required: string[], allowed: string, maxConsecutive?: number } | null}
 */
export function parsePasswordRules(text) {
  if (typeof text !== 'string' || !text.trim()) return null;
  const rules = { required: [], allowed: '' };
  let any = false;
  // Split on ";" but not inside a [custom class].
  const parts = text.slice(0, 2000).match(/(?:\[[^\]]*\]|[^;])+/g) || [];
  for (const part of parts) {
    const m = part.match(/^\s*([a-z-]+)\s*:\s*(.*)$/i);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    if (key === 'minlength' || key === 'maxlength' || key === 'max-consecutive') {
      const n = parseInt(value, 10);
      if (!(n > 0 && n < 1000)) continue;
      if (key === 'minlength') rules.minLength = n;
      else if (key === 'maxlength') rules.maxLength = n;
      else rules.maxConsecutive = n;
      any = true;
    } else if (key === 'required' || key === 'allowed') {
      const classes = (value.match(/\[[^\]]*\]|[^,]+/g) || []).map(parseClass).filter(Boolean);
      if (!classes.length) continue;
      if (key === 'required') rules.required.push([...new Set(classes.join(''))].join(''));
      else rules.allowed = [...new Set(rules.allowed + classes.join(''))].join('');
      any = true;
    }
  }
  return any ? rules : null;
}

/** Rules for this page: the field's attribute, else the site's quirk; then the field's lengths. */
export function rulesFor({ attribute = '', host = '', minLength = 0, maxLength = 0 } = {}) {
  const site = String(host || '').toLowerCase().replace(/^www\./, '');
  const quirk = Object.entries(SITE_QUIRKS).find(([d]) => site === d || site.endsWith(`.${d}`));
  const rules = parsePasswordRules(attribute) || (quirk ? parsePasswordRules(quirk[1]) : null) || { required: [], allowed: '' };
  const max = Number(maxLength);
  const min = Number(minLength);
  if (max > 0 && max < 1000) rules.maxLength = Math.min(rules.maxLength ?? max, max);
  if (min > 0 && min < 1000) rules.minLength = Math.max(rules.minLength ?? min, min);
  return rules;
}

function randomInt(max) {
  const limit = Math.floor(0x100000000 / max) * max;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0] < limit) return buf[0] % max;
  }
}

/** Shuffle without bias (Fisher–Yates with rejection-sampled indexes). */
function shuffle(chars) {
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars;
}

const tooManyRepeats = (chars, max) => {
  if (!max) return false;
  let run = 1;
  for (let i = 1; i < chars.length; i++) {
    run = chars[i] === chars[i - 1] ? run + 1 : 1;
    if (run > max) return true;
  }
  return false;
};

/**
 * A random password that keeps the rules. `length` is what we would like (20 by default);
 * the rules' min/max win. Characters a site disallows by omission are never used.
 */
export function generateWithRules(rules, { length = 20 } = {}) {
  if (!rules || (!rules.required.length && !rules.allowed && rules.maxLength == null && rules.minLength == null && rules.maxConsecutive == null)) {
    return generatePassword({ length });
  }
  const groups = rules.required.map((g) => g.replace(/[ "'\\]/g, '') || g);
  let pool = [...new Set([...groups.join(''), ...rules.allowed])].join('');
  if (!pool) pool = CLASSES.lower + CLASSES.upper + CLASSES.digit + SAFE_SPECIAL;
  // Prefer letters, digits and our safe specials inside the allowed pool.
  const preferred = [...pool].filter((c) => /[A-Za-z0-9]/.test(c) || SAFE_SPECIAL.includes(c)).join('');
  if (preferred.length >= 10) pool = preferred;
  let len = Math.floor(length) || 20;
  if (rules.maxLength != null) len = Math.min(len, rules.maxLength);
  if (rules.minLength != null) len = Math.max(len, rules.minLength);
  len = Math.max(len, groups.length, 1);
  for (let attempt = 0; attempt < 50; attempt++) {
    const chars = groups.map((g) => g[randomInt(g.length)]);
    while (chars.length < len) chars.push(pool[randomInt(pool.length)]);
    shuffle(chars);
    if (!tooManyRepeats(chars, rules.maxConsecutive)) return chars.join('');
  }
  return shuffle(groups.map((g) => g[randomInt(g.length)]).concat([...pool].slice(0, Math.max(0, len - groups.length)))).join('');
}
