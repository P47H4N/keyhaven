// Keyboard shortcuts and the right-click menu.
// Split out of service-worker.js; see that file for how the pieces fit.
import { entryMatchesPage, siteKey } from '../lib/domain.js';
import { getSession, getSettings, sendFill, toTab, touch } from './core.js';
import { codesForPage, fillCodeFor } from './otp.js';

// ---------- keyboard shortcut and right-click menu ----------

export const MENU_TEXT = {
  bn: { fill: 'SecureVault: লগইন বসান', generate: 'SecureVault: শক্ত পাসওয়ার্ড বানান ও বসান', totp: 'SecureVault: 2FA কোড বসান', none: 'এই সাইটের কোনো লগইন SecureVault-এ নেই।', locked: 'SecureVault লক আছে। Toolbar-এর আইকন চেপে unlock করুন।', nototp: 'এই সাইটের কোনো 2FA কোড সেভ করা নেই।' },
  en: { fill: 'SecureVault: Fill login', generate: 'SecureVault: Generate a strong password', totp: 'SecureVault: Fill 2FA code', none: 'No SecureVault login saved for this site.', locked: 'SecureVault is locked. Click the toolbar icon to unlock.', nototp: 'No 2FA code saved for this site.' },
};

export async function menuText() {
  return MENU_TEXT[(await getSettings()).language] || MENU_TEXT.bn;
}

export async function setupMenus() {
  if (!chrome.contextMenus) return;
  const t = await menuText();
  await new Promise((r) => chrome.contextMenus.removeAll(r));
  const add = (id, title) => chrome.contextMenus.create({ id, title, contexts: ['editable'], documentUrlPatterns: ['https://*/*'] }, () => void chrome.runtime.lastError);
  add('sv-fill', t.fill);
  add('sv-totp', t.totp);
  add('sv-generate', t.generate);
}

export async function notifyTab(tabId, text) {
  try { await toTab(tabId, { type: 'sv:toast', text }); } catch { /* page cannot be scripted */ }
}

/** Shortcut / menu: fill this site's login. One match → fill; several → show the list on the page. */
export async function fillActive(tab, what = 'login') {
  if (!tab?.id || !tab.url?.startsWith('https://')) return;
  const t = await menuText();
  const s = await getSession();
  if (!s) {
    try { await chrome.action.openPopup(); } catch { await notifyTab(tab.id, t.locked); }
    return;
  }
  const matches = what === 'otp' ? codesForPage(s.entries, tab.url) : s.entries.filter((e) => entryMatchesPage(e, tab.url));
  if (!matches.length) { await notifyTab(tab.id, what === 'otp' ? t.nototp : t.none); return; }
  await touch();
  if (what === 'otp' && matches.length === 1) {
    const code = await fillCodeFor(matches[0]);
    await toTab(tab.id, { type: 'sv:insert', value: code, site: siteKey(tab.url) });
    return;
  }
  if (matches.length === 1) { await sendFill(tab.id, matches[0], tab.url); return; }
  await toTab(tab.id, { type: 'sv:showList', kind: what });
}
