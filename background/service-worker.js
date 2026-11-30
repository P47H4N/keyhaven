// Keyhaven service worker: the only place that holds the vault key and does crypto.
// Popup, vault page and content scripts talk to it through chrome.runtime messages.
// Entry point: imports the modules below and registers every event listener synchronously,
// as MV3 requires. Modules: core (session, storage, queue), otp, webauthn, health (security check),
// together (offers, imports, emergency, sharing, family), sync (folder / Drive / backups),
// handlers (messages), menus (shortcuts, right-click).
import { installErrorLog, logError } from '../lib/errorlog.js';
import { generatePassword } from '../lib/generator.js';
import { shouldShowWhatsNew } from '../lib/whatsnew.js';
import { AUTOLOCK_ALARM, BACKUP_ALARM, CLIPBOARD_ALARM, CLOUD_ALARM, CLOUD_SOON_ALARM, VaultError, getSettings, isExpired, localGet, lock, panicLock, serial, sessGet, toTab } from './core.js';
import { isExtensionPage, isTopFrameContentScript, route } from './handlers.js';
import { fillActive, setupMenus } from './menus.js';
import { autoBackup, clearClipboard, cloudHandlers, cloudSync, scheduleAutoBackup, scheduleCloud } from './sync.js';
import { NUDGE_ALARM, NUDGE_NOTIFICATION, openSecurityCheck, runNudge, scheduleNudge } from './health.js';
import { setPending } from './together.js';
import { passkeyRequest, pkRequests } from './webauthn.js';

// First statement of the entry, so start-up errors in listeners are caught too.
installErrorLog('background', self);

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (typeof msg?.type === 'string' && msg.type.startsWith('offscreen:')) return false; // for the offscreen page
  if (typeof msg?.type === 'string' && Object.hasOwn(cloudHandlers, msg.type)) {
    (isExtensionPage(sender) ? cloudHandlers[msg.type](msg, sender) : Promise.reject(new VaultError('FORBIDDEN'))).then(
      (result) => sendResponse({ ok: true, ...result }),
      (e) => { logError(`msg:${msg.type}`, e); sendResponse({ ok: false, error: e.code || e.message || 'ERROR', ...(e.extra || {}) }); }
    );
    return true;
  }
  if (msg?.type === 'cs:passkey') {
    // Waits for the user's choice in the passkey window, so it runs outside the one-at-a-time queue.
    (isTopFrameContentScript(sender) ? passkeyRequest(msg, sender) : Promise.reject(new VaultError('FORBIDDEN'))).then(
      (result) => sendResponse({ ok: true, ...result }),
      (e) => { logError('msg:cs:passkey', e); sendResponse({ ok: false, error: e.code || e.message || 'ERROR' }); }
    );
    return true;
  }
  serial(() => route(msg, sender)).then(
    (result) => sendResponse({ ok: true, ...result }),
    (e) => {
      logError(`msg:${typeof msg?.type === 'string' ? msg.type.slice(0, 40) : '?'}`, e);
      sendResponse({ ok: false, error: e.code || e.message || 'ERROR', ...(e.extra || {}) });
    }
  );
  return true; // async response
});

chrome.commands?.onCommand.addListener((command, tab) => {
  serial(async () => {
    const active = tab || (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
    if (command === 'panic-lock') { await panicLock(); return; }
    if (command === 'fill-login') await fillActive(active, 'login');
    if (command === 'fill-totp') await fillActive(active, 'otp');
    if (command === 'generate-password' && active?.url?.startsWith('https://')) {
      await toTab(active.id, { type: 'sv:generate', password: generatePassword({ length: 20 }) });
    }
  }).catch(() => {});
});

chrome.contextMenus?.onClicked.addListener((info, tab) => {
  serial(async () => {
    if (info.frameId) return; // the content script runs in the top frame only
    if (info.menuItemId === 'kh-fill') await fillActive(tab, 'login');
    if (info.menuItemId === 'kh-totp') await fillActive(tab, 'otp');
    if (info.menuItemId === 'kh-generate') await toTab(tab.id, { type: 'sv:generate', password: generatePassword({ length: 20 }) });
  }).catch(() => {});
});

// ---------- auto-lock (F4) ----------

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === CLIPBOARD_ALARM) clearClipboard();
  if (alarm.name === BACKUP_ALARM) serial(() => autoBackup()).catch(() => {});
  if (alarm.name === CLOUD_ALARM || alarm.name === CLOUD_SOON_ALARM) cloudSync().catch(() => {});
  if (alarm.name === NUDGE_ALARM) runNudge().catch(() => {});
  if (alarm.name !== AUTOLOCK_ALARM) return;
  serial(async () => {
    if (!(await sessGet('dk'))) await lock();
    else if (await isExpired()) await lock();
  });
});

chrome.idle.onStateChanged.addListener((state) => {
  if (state === 'locked') serial(() => lock()); // Windows/OS screen lock
});

chrome.tabs.onRemoved.addListener((tabId) => {
  serial(() => setPending(tabId, null));
  for (const r of pkRequests.values()) if (r.tabId === tabId) r.finish({ error: 'AbortError' });
});

// The weekly nudge: a click (or its button) opens the security check.
chrome.notifications?.onClicked.addListener((id) => { if (id === NUDGE_NOTIFICATION) openSecurityCheck(); });
chrome.notifications?.onButtonClicked.addListener((id) => { if (id === NUDGE_NOTIFICATION) openSecurityCheck(); });

chrome.windows?.onRemoved.addListener((windowId) => {
  // The user closed Keyhaven's passkey window without choosing.
  for (const r of pkRequests.values()) if (r.windowId === windowId) r.finish({ error: 'NotAllowedError' });
});

chrome.runtime.onInstalled.addListener(async ({ reason, previousVersion }) => {
  await setupMenus();
  await scheduleAutoBackup();
  await scheduleCloud();
  await scheduleNudge();
  if (reason === 'install' && !(await localGet('vault'))) {
    chrome.tabs.create({ url: chrome.runtime.getURL('options/options.html') });
  }
  if (reason === 'update' && shouldShowWhatsNew(previousVersion, chrome.runtime.getManifest().version)
      && (await getSettings()).whatsNew !== false && (await localGet('vault'))) {
    chrome.tabs.create({ url: chrome.runtime.getURL(`pages/whatsnew.html?from=${encodeURIComponent(previousVersion)}`) });
  }
});
chrome.runtime.onStartup?.addListener(() => { setupMenus(); scheduleAutoBackup(); scheduleCloud(); scheduleNudge(); });

// After a self-reload (stale service worker, see lib/ui.js), reopen the page the user was on.
(async () => {
  const url = await localGet('reopenAfterReload');
  if (!url) return;
  await chrome.storage.local.remove('reopenAfterReload');
  if (typeof url === 'string' && url.startsWith(chrome.runtime.getURL(''))) chrome.tabs.create({ url });
})();
