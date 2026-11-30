// Bengali / English UI. The Bengali text is the key: t('সেভ করুন') → 'Save' in English.
// English is the default. Missing translations fall back to Bengali, so nothing ever shows blank.
// Extension pages share localStorage, so the choice is known before the first message.
import { EN } from './i18n-en.js';

const KEY = 'khLang';
const BN_DIGITS = '০১২৩৪৫৬৭৮৯';

let lang = (() => {
  try { return localStorage.getItem(KEY) === 'bn' ? 'bn' : 'en'; } catch { return 'en'; }
})();

export const getLang = () => lang;
export const locale = () => (lang === 'en' ? 'en-GB' : 'bn-BD');

export function setLang(l) {
  lang = l === 'bn' ? 'bn' : 'en';
  try { localStorage.setItem(KEY, lang); } catch { /* not available */ }
  if (typeof document !== 'undefined') document.documentElement.lang = lang;
}

export function num(n) {
  return lang === 'bn' ? String(n).replace(/[0-9]/g, (d) => BN_DIGITS[d]) : String(n);
}

/** Translate, then fill {name} placeholders (numbers get the right digits). */
export function t(s, vars) {
  let out = lang === 'en' ? EN[s] ?? s : s;
  if (vars) out = out.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? (typeof vars[k] === 'number' ? num(vars[k]) : String(vars[k])) : m));
  return out;
}

/** Translate the static Bengali text and labels written in an HTML page. */
export function translateDom(root = document.body) {
  if (typeof document !== 'undefined') document.documentElement.lang = lang;
  if (lang !== 'en' || !root) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const raw = node.nodeValue;
    const key = raw.trim();
    if (!key || !(key in EN)) continue;
    node.nodeValue = raw.replace(key, EN[key]);
  }
  for (const el of root.querySelectorAll('[placeholder], [title], [aria-label]')) {
    for (const attr of ['placeholder', 'title', 'aria-label']) {
      const v = el.getAttribute(attr);
      if (v && v.trim() in EN) el.setAttribute(attr, EN[v.trim()]);
    }
  }
  if (document.title in EN) document.title = EN[document.title];
}
