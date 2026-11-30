// Vault page: import, backups, restore, emergency kit, folder sync and the Sync page.
// Split out of options.js (code health, roadmap 5.1); shared page state comes from there.
import { send, h, $, show, icon, errorText, flash, toast, formatDate, locale, t } from '../lib/ui.js';
import { syncWith } from '../lib/cloud/sync.js';
import { backupDue } from '../lib/cloud/backups.js';
import { folderProviderFor } from '../lib/cloud/folder.js';
import { syncAllFamilies } from './together.js';
import { flashEl, current, page, handleError, navigate, loadEntries, settings, setSettingsState } from './options.js';

// ---------- import (F6): Chrome, Edge, Firefox, Bitwarden, LastPass, 1Password ----------

$('#openChromePm').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://password-manager/settings' }));
$('#openChromePm2').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://password-manager/passwords' }));

const SOURCE_NAMES = { chrome: 'Chrome / Edge', firefox: 'Firefox', bitwarden: 'Bitwarden', lastpass: 'LastPass', '1password': '1Password', csv: 'CSV' };

async function importCsvFile(file) {
  const out = $('#importResult');
  try {
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) throw Object.assign(new Error(), { code: 'CSV_FORMAT' });
    const r = await send('importCsv', { text: await file.text() });
    const parts = [t('{src} থেকে {n}টা আইটেম import হয়েছে।', { src: SOURCE_NAMES[r.source] || 'CSV', n: r.added })];
    if (r.duplicates) parts.push(t('{n}টা আগে থেকেই ছিল, বাদ দেওয়া হয়েছে।', { n: r.duplicates }));
    if (r.skipped) parts.push(t('{n}টা সারিতে ঠিকানা বা পাসওয়ার্ড ছিল না।', { n: r.skipped }));
    flash(out, parts.join(' '), 'ok', 0);
    show($('#cleanupCard'), r.added + r.duplicates > 0);
    show($('#wipeChrome'), r.source === 'chrome');
    await loadEntries();
    scheduleSync();
  } catch (e) {
    if (e.code === 'LOCKED') return handleError(e);
    flash(out, errorText(e), 'err', 0);
  } finally {
    $('#csvFile').value = '';
  }
}

$('#csvFile').addEventListener('change', () => importCsvFile($('#csvFile').files[0]));
const drop = $('#csvDrop');
drop.addEventListener('dragover', (ev) => { ev.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (ev) => {
  ev.preventDefault();
  drop.classList.remove('over');
  importCsvFile(ev.dataTransfer.files[0]);
});

$('#wipeChrome').addEventListener('click', async () => {
  // Ask for the permission first, while the click still counts as a user gesture.
  let granted = false;
  try { granted = await chrome.permissions.request({ permissions: ['browsingData'] }); } catch { /* ignore */ }
  if (!granted) {
    return flash(flashEl, t('অনুমতি না দেওয়ায় মোছা যায়নি। “নিজে হাতে মুছব” দিয়ে Chrome-এর পাসওয়ার্ড পেজ থেকে মুছুন।'), 'warn', 0);
  }
  const ok = confirm(t('Chrome-এ সেভ করা সব পাসওয়ার্ড মুছে ফেলবেন?\n\nSecureVault-এর পাসওয়ার্ড থাকবে, কিন্তু Chrome-এর কপি (সিঙ্ক চালু থাকলে Google অ্যাকাউন্টেরটাও) স্থায়ীভাবে মুছে যাবে।'));
  if (!ok) return;
  try {
    await chrome.browsingData.removePasswords({});
    flash(flashEl, t('Chrome-এর সেভ করা পাসওয়ার্ড মোছার নির্দেশ দেওয়া হয়েছে। Chrome-এর Password Manager খুলে একবার মিলিয়ে নিন।'), 'ok', 0);
  } catch (e) {
    flash(flashEl, t('Chrome মুছতে দেয়নি ({msg})। “নিজে হাতে মুছব” ব্যবহার করুন।', { msg: e.message }), 'err', 0);
  } finally {
    chrome.permissions.remove({ permissions: ['browsingData'] }).catch(() => {});
  }
});

// ---------- backup & restore (F14) ----------

$('#exportBackup').addEventListener('click', async () => {
  try {
    const { backup } = await send('exportBackup');
    downloadJson(backup, `securevault-backup-${backup.exportedAt.slice(0, 10)}.svault`);
    paintLastBackup();
    toast(t('{n}টা আইটেমের ব্যাকআপ ডাউনলোড হয়েছে', { n: backup.count }));
  } catch (e) { handleError(e); }
});

export function downloadJson(obj, name) {
  const blob = new Blob([JSON.stringify(obj)], { type: 'application/json' });
  const a = h('a', { href: URL.createObjectURL(blob), download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export async function paintLastBackup() {
  let st;
  try { st = await send('backupStatus'); } catch { return; }
  // Older versions kept the time in this page's storage.
  const at = Math.max(st.lastBackupAt || 0, Number(localStorage.getItem('lastBackupAt')) || 0);
  const days = at ? Math.floor((Date.now() - at) / 86400000) : null;
  $('#lastBackup').textContent = at
    ? `${t('শেষ ব্যাকআপ')}: ${formatDate(at)}${days >= 30 ? ` · ${t('{n} দিন আগে, নতুন একটা নিন', { n: days })}` : ''}`
    : t('এখনো কোনো ব্যাকআপ নেওয়া হয়নি।');
  $('#lastBackup').classList.toggle('warn-text', !at || days >= 30);
  const folder = folderSupported() ? await idbGet('syncHandle') : null;
  const where = { downloads: st.canDownload || !!chrome.permissions, gdrive: !!st.gdriveConnected, folder: folder?.kind === 'directory' };
  for (const o of $('#autoBackupTo').options) o.disabled = !where[o.value] && o.value !== st.autoBackupTo;
  $('#autoBackupTo').value = st.autoBackupTo;
  $('#autoBackupDays').value = String(st.autoBackupDays || 0);
  show($('#autoBackupNow'), !!st.autoBackupDays);
  const name = { downloads: t('Downloads ফোল্ডার'), gdrive: 'Google Drive', folder: t('লোকাল ফোল্ডার') }[st.autoBackupTo];
  let text = '';
  if (st.autoBackupDays) {
    text = st.lastAutoBackupAt ? `${t('শেষ আপনা-আপনি ব্যাকআপ')}: ${formatDate(st.lastAutoBackupAt)}` : t('প্রথম ব্যাকআপ এক মিনিটের মধ্যে নেওয়া হবে।');
    if (!where[st.autoBackupTo]) text = t('{name} connect করা নেই, তাই ব্যাকআপ হচ্ছে না। Sync পেজ থেকে connect করুন, অথবা অন্য জায়গা বাছুন।', { name });
    else if (st.autoBackupTo === 'folder') text += ` · ${t('লোকাল ফোল্ডারে ব্যাকআপ হয় SecureVault-এর এই পেজ খোলা থাকলে।')}`;
  }
  $('#autoBackupStatus').textContent = text;
  $('#autoBackupStatus').classList.toggle('warn-text', !!st.autoBackupDays && !where[st.autoBackupTo]);
}
paintLastBackup();

/** Downloads needs the optional "downloads" permission; ask while the change is still a user gesture. */
async function needDownloads(days, to) {
  if (!days || to !== 'downloads') return true;
  return chrome.permissions.request({ permissions: ['downloads'] });
}

$('#autoBackupDays').addEventListener('change', async (ev) => {
  const days = Number(ev.target.value);
  try {
    if (!(await needDownloads(days, $('#autoBackupTo').value))) {
      ev.target.value = '0';
      toast(t('অনুমতি না দেওয়ায় আপনা-আপনি ব্যাকআপ চালু হয়নি।'), 'err');
      return;
    }
    setSettingsState((await send('setSettings', { autoBackupDays: days })).settings);
    toast(t('সেভ হয়েছে'));
  } catch (e) { handleError(e); }
  paintLastBackup();
});

$('#autoBackupTo').addEventListener('change', async (ev) => {
  const to = ev.target.value;
  try {
    if (!(await needDownloads(Number($('#autoBackupDays').value), to))) {
      toast(t('অনুমতি না দেওয়ায় আপনা-আপনি ব্যাকআপ চালু হয়নি।'), 'err');
      paintLastBackup();
      return;
    }
    setSettingsState((await send('setSettings', { autoBackupTo: to })).settings);
    toast(t('সেভ হয়েছে'));
  } catch (e) { handleError(e); }
  paintLastBackup();
});

$('#autoBackupNow').addEventListener('click', async () => {
  const to = $('#autoBackupTo').value;
  try {
    const ok = to === 'folder' ? !!(await folderBackupNow({ auto: true })) : (await send('autoBackupNow')).ok;
    const done = {
      downloads: t('ব্যাকআপ Downloads/SecureVault ফোল্ডারে রাখা হয়েছে'),
      gdrive: t('Google Drive-এ ব্যাকআপ রাখা হয়েছে'),
      folder: t('লোকাল ফোল্ডারে ব্যাকআপ রাখা হয়েছে'),
    }[to];
    toast(ok ? done : t('ব্যাকআপ নেওয়া যায়নি।'), ok ? undefined : 'err');
  } catch (e) { handleError(e); }
  paintLastBackup();
});

// ---------- restore from cloud ----------
// Every connected service keeps dated backups apart from the sync file, so a bad merge or
// ransomware that encrypted the synced folder can be rolled back to an earlier day.

const SOURCES = {
  gdrive: {
    label: () => t('Google Drive-এর ব্যাকআপ'),
    list: async () => (await send('cloud:backups')).backups,
    read: async (id) => (await send('cloud:readBackup', { id })).backup,
  },
  folder: {
    label: () => t('লোকাল ফোল্ডারের ব্যাকআপ'),
    list: async () => (await folderProvider({ interactive: true })).listBackups(),
    read: async (id) => (await folderProvider({ interactive: true })).readBackup(id),
  },
};

export async function renderRestoreSources() {
  const box = $('#cloudRestoreSources');
  let c = { connected: false };
  try { c = await send('cloud:status'); } catch { /* shown as not connected */ }
  const folder = folderSupported() ? await idbGet('syncHandle') : null;
  const have = [c.connected && 'gdrive', folder?.kind === 'directory' && 'folder'].filter(Boolean);
  if (!have.length) {
    box.replaceChildren(
      h('span', { class: 'small muted' }, t('কোনো cloud connect করা নেই।')),
      h('button', { type: 'button', onclick: () => navigate('sync') }, icon('cloud'), t('Sync পেজে connect করুন')));
    $('#cloudRestoreList').replaceChildren();
    return;
  }
  box.replaceChildren(...have.map((id) => h('button', { type: 'button', onclick: () => showRestoreList(id) },
    icon(id === 'gdrive' ? 'cloud' : 'folder'), SOURCES[id].label())));
}

const dayText = (name) => {
  const day = /(\d{4}-\d{2}-\d{2})/.exec(name)?.[1];
  return day ? new Date(`${day}T12:00:00Z`).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' }) : name;
};
const sizeText = (n) => (n ? `${Math.max(1, Math.round(n / 1024))} KB` : '');

async function showRestoreList(id) {
  const out = $('#cloudRestoreList');
  const src = SOURCES[id];
  out.replaceChildren(h('p', { class: 'small muted' }, t('ব্যাকআপের তালিকা আনা হচ্ছে…')));
  let list;
  try { list = await src.list(); } catch (e) { out.replaceChildren(); handleError(e); return; }
  if (!list.length) {
    out.replaceChildren(h('p', { class: 'small muted' }, t('এখানে এখনো কোনো ব্যাকআপ নেই।')));
    return;
  }
  out.replaceChildren(
    h('h3', {}, src.label(), ` · ${t('{n}টা', { n: list.length })}`),
    h('div', { class: 'list' }, ...list.map((b) => h('div', { class: 'backup-row' },
      icon('history', 16),
      h('div', { class: 'grow' },
        h('span', {}, dayText(b.name)),
        h('span', { class: 'small muted' }, [b.modifiedTime ? timeText(b.modifiedTime) : '', sizeText(b.size)].filter(Boolean).join(' · '))),
      h('button', { type: 'button', class: 'small-btn', onclick: () => restoreFrom(src, b) }, icon('undo', 15), t('ফেরত আনুন'))))));
}

async function restoreFrom(src, b) {
  let backup;
  try { backup = await src.read(b.id); } catch (e) { handleError(e); return; }
  const password = await askPassword(t('ব্যাকআপের master password'), t('ব্যাকআপটা যে master password দিয়ে বানানো, সেটা দিন। ব্যাকআপের আইটেমগুলো এখানকার vault-এ যোগ হবে (একই আইটেম দুবার হবে না)।'));
  if (password == null) return;
  try {
    const res = await send('importBackup', { backup, password });
    toast(t('{n}টা আইটেম ফিরে এসেছে · {d}টা আগে থেকেই ছিল', { n: res.added, d: res.duplicates }), 'ok', 4000);
    await loadEntries();
    scheduleSync();
  } catch (e) { handleError(e); }
}

// ---------- emergency kit (printed, never saved as a file by SecureVault) ----------

function printKit(words) {
  const line = (label) => h('div', { class: 'kit-line' }, h('span', {}, label), h('span', { class: 'kit-blank' }));
  const kit = h('div', { id: 'printKit' },
    h('h1', {}, t('SecureVault জরুরি কিট')),
    h('p', {}, `${t('তৈরি')}: ${formatDate(Date.now())}`),
    h('p', { class: 'kit-warn' }, t('এই কাগজ দিয়ে আপনার সব পাসওয়ার্ড খোলা যায়। আলমারি, লকার বা অন্য নিরাপদ জায়গায় রাখুন। ছবি তুলবেন না, কাউকে দেবেন না।')),
    h('h2', {}, t('Recovery key (২৪টা শব্দ)')),
    h('ol', { class: 'kit-words' }, ...Array.from({ length: 24 }, (_, i) => h('li', {}, words?.[i] || ''))),
    h('h2', {}, t('নিজে হাতে লিখুন')),
    line(t('Master password (ইচ্ছা হলে)')),
    line(t('ব্যাকআপ ফাইল কোথায় রাখা')),
    line(t('Sync ফাইল কোথায় (Drive / OneDrive ফোল্ডার)')),
    h('h2', {}, t('Vault ফেরত আনার ধাপ')),
    h('ol', {},
      h('li', {}, t('Chrome, Edge বা Firefox-এ SecureVault extension ইনস্টল করুন।')),
      h('li', {}, t('Master password মনে থাকলে: সেটআপে “Sync ফাইল থেকে শুরু করুন”, অথবা নতুন vault বানিয়ে “ব্যাকআপ ও রিস্টোর” থেকে ব্যাকআপ ফাইল রিস্টোর করুন।')),
      h('li', {}, t('Master password ভুলে গেলে: লক পেজে “Master password ভুলে গেছেন?” চেপে ওপরের ২৪টা শব্দ লিখুন, তারপর নতুন master password দিন।'))));
  document.body.append(kit);
  const cleanup = () => { kit.remove(); window.removeEventListener('afterprint', cleanup); };
  window.addEventListener('afterprint', cleanup);
  window.print();
  setTimeout(cleanup, 60000); // in case afterprint never fires
}
$('#printKitWords').addEventListener('click', () => printKit([...$('#recoveryWords').children].map((li) => li.textContent)));
$('#printKitBlank').addEventListener('click', () => printKit(null));

$('#restoreForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const out = $('#restoreResult');
  const file = $('#backupFile').files[0];
  if (!file) return flash(out, t('আগে ব্যাকআপ ফাইল বাছুন।'), 'err', 0);
  const btn = $('#restoreBtn');
  btn.disabled = true;
  try {
    let backup;
    try { backup = JSON.parse(await file.text()); } catch { throw Object.assign(new Error(), { code: 'BACKUP_FORMAT' }); }
    const r = await send('importBackup', { backup, password: $('#backupPw').value });
    $('#backupPw').value = '';
    $('#backupFile').value = '';
    flash(out, r.duplicates
      ? t('{n}টা আইটেম যোগ হয়েছে, {d}টা আগে থেকেই ছিল।', { n: r.added, d: r.duplicates })
      : t('{n}টা আইটেম যোগ হয়েছে।', { n: r.added }), 'ok', 0);
    await loadEntries();
    scheduleSync();
  } catch (e) {
    if (e.code === 'LOCKED') return handleError(e);
    flash(out, errorText(e), 'err', 0);
  } finally {
    btn.disabled = false;
  }
});

// ---------- folder sync ----------
// The file handle lives in IndexedDB (extension pages only). The service worker does the
// merging and the crypto; this page only reads and writes the encrypted file.

export const SYNC_TYPES = [{ description: 'SecureVault sync', accept: { 'application/json': ['.svault'] } }];
export const syncSupported = () => typeof window.showSaveFilePicker === 'function' && typeof indexedDB !== 'undefined';
const folderSupported = () => typeof window.showDirectoryPicker === 'function' && typeof indexedDB !== 'undefined';

function idb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('securevault', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
export async function idbGet(key) {
  const db = await idb();
  return new Promise((resolve) => {
    const r = db.transaction('kv').objectStore('kv').get(key);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => resolve(undefined);
  });
}
export async function idbSet(key, value) {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('kv', 'readwrite');
    if (value === undefined) tx.objectStore('kv').delete(key); else tx.objectStore('kv').put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function readSyncFile(handle) {
  const file = await handle.getFile();
  const text = await file.text();
  if (!text.trim()) return null;
  try { return JSON.parse(text); } catch { throw Object.assign(new Error(), { code: 'SYNC_FORMAT' }); }
}

export function askPassword(title, text) {
  const dlg = $('#pwDialog');
  $('#pwDialogTitle').textContent = title;
  $('#pwDialogText').textContent = text;
  $('#pwDialogInput').value = '';
  dlg.showModal();
  $('#pwDialogInput').focus();
  return new Promise((resolve) => {
    const done = (v) => {
      $('#pwDialogForm').removeEventListener('submit', onOk);
      $('#pwDialogCancel').removeEventListener('click', onCancel);
      $('#pwDialogInput').value = '';
      if (dlg.open) dlg.close();
      resolve(v);
    };
    const onOk = (ev) => { ev.preventDefault(); done($('#pwDialogInput').value); };
    const onCancel = () => done(null);
    $('#pwDialogForm').addEventListener('submit', onOk);
    $('#pwDialogCancel').addEventListener('click', onCancel);
    dlg.addEventListener('cancel', onCancel, { once: true });
  });
}

let syncBusy = false;
let syncTimer = null;
let syncLast = null; // { ok, at, message, code }

// What the page knows about the local folder (the service worker cannot see it).
const FOLDER_STATE = 'folderSync';
async function folderState() {
  return (await chrome.storage.local.get(FOLDER_STATE))[FOLDER_STATE] || {};
}
async function setFolderState(patch) {
  const next = { ...(await folderState()), ...patch };
  await chrome.storage.local.set({ [FOLDER_STATE]: next });
  return next;
}

/** The local folder (or, from older versions, a single file) with read/write permission. */
async function folderProvider({ interactive = false } = {}) {
  const handle = await idbGet('syncHandle');
  if (!handle) throw Object.assign(new Error(), { code: 'CLOUD_NOT_CONNECTED' });
  let perm = await handle.queryPermission({ mode: 'readwrite' });
  if (perm !== 'granted' && interactive) perm = await handle.requestPermission({ mode: 'readwrite' });
  if (perm !== 'granted') throw Object.assign(new Error(), { code: 'SYNC_NEEDS_CLICK' });
  return folderProviderFor(handle);
}

/** Write today's dated backup into the folder's "SecureVault backups". */
async function folderBackupNow({ auto = false, provider = null } = {}) {
  const p = provider || await folderProvider({ interactive: true });
  if (!p.canBackup) throw Object.assign(new Error(), { code: 'FOLDER_NO_BACKUPS' });
  const { backup } = await send('cloud:backupFile');
  const b = await p.writeBackup(backup);
  await setFolderState({ lastBackupAt: Date.now(), lastBackupName: b.name, backupCount: b.count });
  await send('cloud:backedUp', { auto });
  return b;
}

/** Merge with the folder's sync file. `interactive` = started by a click (may ask for permission). */
async function syncNow({ interactive = false, forceBackup = false } = {}) {
  if (syncBusy || current !== 'app') return;
  if (!(await idbGet('syncHandle'))) return;
  syncBusy = true;
  if (page === 'sync') renderFolderCard();
  let joined = false;
  try {
    const provider = await folderProvider({ interactive });
    const r = await syncWith(provider, async (file) => {
      if (!file) return send('syncExport');
      try {
        return await send('syncMerge', { file });
      } catch (e) {
        if (e.code !== 'SYNC_OTHER_VAULT' || !interactive) throw e;
        const j = await joinOtherVault(file);
        if (!j) throw Object.assign(new Error(), { code: 'CANCELLED' });
        joined = true;
        return j;
      }
    });
    await setFolderState({ lastSyncAt: Date.now(), error: null, errorAt: 0 });
    syncLast = { ok: true, at: Date.now(), message: r.localChanged || joined ? t('অন্য কম্পিউটারের বদলগুলো আনা হয়েছে।') : t('সব মিলে আছে।') };
    if (r.localChanged || joined) await loadEntries();
    // A dated backup once a day, next to the sync file.
    if (provider.canBackup && (forceBackup || backupDue((await folderState()).lastBackupAt))) {
      await folderBackupNow({ provider, auto: settings.autoBackupTo === 'folder' && !!settings.autoBackupDays });
    }
  } catch (e) {
    if (e.code === 'CANCELLED') return;
    syncLast = { ok: false, at: Date.now(), message: errorText(e), code: e.code };
    if (e.code !== 'SYNC_NEEDS_CLICK') await setFolderState({ error: e.code || 'ERROR', errorAt: Date.now() });
    if (e.code === 'LOCKED') handleError(e);
  } finally {
    syncBusy = false;
    if (page === 'sync') renderFolderCard();
  }
}

async function joinOtherVault(file) {
  const ok = confirm(t('এই sync ফাইলে অন্য কম্পিউটারের vault আছে।\n\nদুটো মিলিয়ে একটা করবেন? এখানকার সব আইটেম ওই vault-এ যোগ হবে, আর এরপর থেকে এখানেও ওই vault-এর master password ও recovery key চলবে (এখানকারটা আর চলবে না)।'));
  if (!ok) return null;
  const password = await askPassword(t('অন্য vault-এর master password'), t('যে কম্পিউটারে sync ফাইলটা বানানো হয়েছিল, সেখানকার master password দিন।'));
  if (password == null) return null;
  const r = await send('syncJoin', { file, password });
  toast(t('দুটো vault মিলে গেছে · মোট {n}টা আইটেম', { n: r.count }), 'ok', 4000);
  return { ...r, localChanged: true, joined: true };
}

export function scheduleSync() {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => { syncNow(); syncAllFamilies(); }, 2000);
}

export async function autoSync() {
  if (syncSupported() && (await idbGet('syncHandle'))) syncNow();
  syncAllFamilies();
}
setInterval(() => { if (current === 'app') autoSync(); }, 60000);
window.addEventListener('focus', () => { if (current === 'app') autoSync(); });

/** Link a handle (a folder, or a single sync file) and do the first sync. */
async function linkHandle(handle) {
  if ((await handle.requestPermission({ mode: 'readwrite' })) !== 'granted') throw Object.assign(new Error(), { code: 'SYNC_PERMISSION' });
  const prev = await idbGet('syncHandle');
  const prevState = await folderState();
  await idbSet('syncHandle', handle);
  await chrome.storage.local.remove(FOLDER_STATE);
  syncLast = null;
  await syncNow({ interactive: true, forceBackup: true });
  if (syncLast?.ok === false) {
    await idbSet('syncHandle', prev);
    await chrome.storage.local.set({ [FOLDER_STATE]: prevState });
    flash(flashEl, syncLast.message, 'err', 0);
    syncLast = null;
  } else if (syncLast) {
    toast(handle.kind === 'directory' ? t('লোকাল ফোল্ডার connect হয়েছে') : t('Sync চালু হয়েছে'), 'ok');
  }
  renderSync();
}

async function linkSyncFolder() {
  try {
    if (!folderSupported()) throw Object.assign(new Error(), { code: 'SYNC_UNSUPPORTED' });
    await linkHandle(await window.showDirectoryPicker({ id: 'securevault-sync', mode: 'readwrite' }));
  } catch (e) {
    if (e?.name === 'AbortError') return;
    handleError(e);
  }
}

async function linkSyncFile() {
  try {
    const [handle] = await window.showOpenFilePicker({ types: SYNC_TYPES, multiple: false });
    await linkHandle(handle);
  } catch (e) {
    if (e?.name === 'AbortError') return;
    handleError(e);
  }
}

// ---------- the Sync page: one card per storage service ----------

let cloudBusy = false;
let cloudPulledAt = null;

const timeText = (at) => new Date(at).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const whenText = (at) => (at ? timeText(at) : t('এখনো হয়নি'));

/** One provider card: logo, name, connected badge, facts, a status line and buttons. */
function providerCard(card, { logo, title, connected, intro = [], facts = [], status = '', actions = [] }) {
  card.replaceChildren(
    h('div', { class: 'provider-head' },
      h('span', { class: 'provider-logo' }, icon(logo, 20)),
      h('h3', {}, title),
      h('span', { class: `badge ${connected ? 'ok' : ''}` }, connected ? t('Connect করা') : t('Connect করা নেই'))),
    ...intro,
    facts.length ? h('dl', { class: 'provider-facts' }, ...facts.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])) : '',
    status,
    h('div', { class: 'row wrap' }, ...actions));
}

const backupFact = (at, count) => [t('শেষ ব্যাকআপ'), `${whenText(at)}${count ? ` · ${t('{n}টা রাখা আছে', { n: count })}` : ''}`];

async function cloudAction(type, extra = {}) {
  cloudBusy = true;
  renderCloud();
  try {
    return await send(type, extra);
  } catch (e) {
    handleError(e);
    return null;
  } finally {
    cloudBusy = false;
    renderCloud();
  }
}

async function cloudJoin() {
  const ok = confirm(t('Google Drive-এ অন্য কম্পিউটারের vault আছে।\n\nদুটো মিলিয়ে একটা করবেন? এখানকার সব আইটেম ওই vault-এ যোগ হবে, আর এরপর থেকে এখানেও ওই vault-এর master password ও recovery key চলবে (এখানকারটা আর চলবে না)।'));
  if (!ok) return;
  const password = await askPassword(t('অন্য vault-এর master password'), t('যে কম্পিউটারে প্রথম Google Drive connect করা হয়েছিল, সেখানকার master password দিন।'));
  if (password == null) return;
  const r = await cloudAction('cloud:join', { password });
  if (r) {
    toast(t('দুটো vault মিলে গেছে · মোট {n}টা আইটেম', { n: r.count }), 'ok', 4000);
    await loadEntries();
  }
}

/** Open the Backup page's "Restore from cloud" list for one service. */
function openRestore(id) {
  navigate('backup');
  $('#cloudRestoreCard').scrollIntoView({ block: 'start' });
  showRestoreList(id);
}

export async function renderCloud() {
  const card = $('#cloudCard');
  if (!card) return;
  let c;
  try { c = await send('cloud:status'); } catch { return; }
  if (c.pulledAt && cloudPulledAt !== null && c.pulledAt !== cloudPulledAt) loadEntries();
  cloudPulledAt = c.pulledAt || 0;
  if (!c.connected) {
    providerCard(card, {
      logo: 'cloud', title: 'Google Drive', connected: false,
      intro: [
        h('p', { class: 'small' }, t('একবার connect করলেই হলো। SecureVault নিজেই প্রতি ৫ মিনিটে আর প্রতিটা বদলের পর sync করে, এই পেজ খোলা না থাকলেও। Drive-এর একটা লুকানো অ্যাপ-ফোল্ডারে শুধু encrypted ফাইল যায় — SecureVault ছাড়া কেউ ফোল্ডারটা দেখে না।')),
        c.configured ? '' : h('p', { class: 'flash warn' }, t(errorText({ code: 'CLOUD_NOT_CONFIGURED' })),
          c.redirectUrl ? [h('br'), t('Redirect URI'), ': ', h('span', { class: 'mono' }, c.redirectUrl)] : ''),
      ],
      actions: [h('button', { class: 'primary', disabled: cloudBusy || !c.configured || null, onclick: async () => {
        const r = await cloudAction('cloud:connect');
        if (r?.needsJoin) await cloudJoin();
        else if (r) { toast(t('Google Drive connect হয়েছে'), 'ok'); await loadEntries(); }
      } }, icon('cloud'), cloudBusy ? t('Connect হচ্ছে…') : t('Connect'))],
    });
    return;
  }
  providerCard(card, {
    logo: 'cloud', title: 'Google Drive', connected: true,
    facts: [
      [t('অ্যাকাউন্ট'), h('span', { class: 'mono' }, c.email || 'Google')],
      [t('শেষ sync'), whenText(c.lastSyncAt)],
      backupFact(c.lastBackupAt, c.backupCount),
    ],
    status: c.error
      ? h('p', { class: `flash ${c.needsJoin ? 'warn' : 'err'}` }, t(errorText({ code: c.error })), c.errorAt ? ` (${timeText(c.errorAt)})` : '')
      : '',
    actions: [
      c.needsJoin ? h('button', { class: 'primary', disabled: cloudBusy || null, onclick: cloudJoin }, t('দুটো vault মিলিয়ে নিন')) : '',
      h('button', { class: c.needsJoin ? '' : 'primary', disabled: cloudBusy || null, onclick: async () => {
        const r = await cloudAction('cloud:sync');
        if (r && !r.error) toast(t('সব মিলে আছে।'), 'ok');
      } }, icon('refresh'), cloudBusy ? t('Sync হচ্ছে…') : t('এখনই sync করুন')),
      h('button', { disabled: cloudBusy || null, onclick: async () => {
        const r = await cloudAction('cloud:backupNow');
        if (r && !r.error) toast(t('Google Drive-এ ব্যাকআপ রাখা হয়েছে'), 'ok');
      } }, icon('download'), t('এখনই ব্যাকআপ')),
      h('button', { disabled: cloudBusy || null, onclick: () => openRestore('gdrive') }, icon('history'), t('ব্যাকআপগুলো')),
      h('button', { class: 'danger', disabled: cloudBusy || null, onclick: async () => {
        if (!confirm(t('এই কম্পিউটারে Google Drive sync বন্ধ করবেন? Drive-এর ফাইল ও ব্যাকআপ মুছবে না, আর এখানকার vault যেমন আছে থাকবে।'))) return;
        await cloudAction('cloud:disconnect');
      } }, t('Disconnect')),
    ],
  });
}

// The service worker syncs on its own; repaint when it writes its state.
chrome.storage.onChanged?.addListener((changes, area) => {
  if (area === 'local' && changes.cloud && current === 'app' && !cloudBusy) renderCloud();
});

async function renderFolderCard() {
  const card = $('#syncCard');
  const title = t('লোকাল ফোল্ডার');
  if (!syncSupported()) {
    providerCard(card, { logo: 'folder', title, connected: false, intro: [h('p', { class: 'small muted' }, t(errorText({ code: 'SYNC_UNSUPPORTED' })))] });
    return;
  }
  const handle = await idbGet('syncHandle');
  if (!handle) {
    providerCard(card, {
      logo: 'folder', title, connected: false,
      intro: [
        h('p', { class: 'small' }, t('কোনো সার্ভার বা sign-in ছাড়াই: কম্পিউটারের একটা ফোল্ডার বাছুন — সাধারণত Google Drive, OneDrive বা Dropbox ডেস্কটপ অ্যাপের ফোল্ডার, যেটা অ্যাপটা নিজেই সব কম্পিউটারে পৌঁছে দেয়।')),
        h('ol', { class: 'howto' },
          h('li', {}, t('“Connect” চেপে ফোল্ডারটা বাছুন, যেমন'), ' ', h('span', { class: 'mono' }, 'G:\\My Drive')),
          h('li', {}, t('অন্য কম্পিউটারে একই ফোল্ডার বাছুন, অথবা সেটআপের সময় “Sync ফাইল থেকে শুরু করুন”।'))),
        h('p', { class: 'small muted' }, t('Sync হয় SecureVault-এর এই পেজ খোলা থাকলে: খুললেই, কিছু বদলালেই, আর প্রতি মিনিটে একবার।')),
      ],
      actions: [
        h('button', { class: 'primary', disabled: !folderSupported() || null, onclick: linkSyncFolder }, icon('folder'), t('Connect')),
        h('button', { onclick: linkSyncFile }, icon('upload'), t('আগের sync ফাইল বাছুন')),
      ],
    });
    return;
  }
  const st = await folderState();
  const isFolder = handle.kind === 'directory';
  let status = '';
  if (syncLast?.code === 'SYNC_NEEDS_CLICK') status = h('p', { class: 'flash warn' }, syncLast.message);
  else if (syncLast?.ok === false) status = h('p', { class: 'flash err' }, `${syncLast.message} (${timeText(syncLast.at)})`);
  else if (!isFolder) status = h('p', { class: 'flash warn' }, t(errorText({ code: 'FOLDER_NO_BACKUPS' })));
  providerCard(card, {
    logo: 'folder', title, connected: true,
    facts: [
      [isFolder ? t('ফোল্ডার') : t('ফাইল'), h('span', { class: 'mono' }, handle.name)],
      [t('শেষ sync'), whenText(st.lastSyncAt)],
      ...(isFolder ? [backupFact(st.lastBackupAt, st.backupCount)] : []),
    ],
    status,
    actions: [
      h('button', { class: 'primary', disabled: syncBusy || null, onclick: () => syncNow({ interactive: true }) }, icon('refresh'), syncBusy ? t('Sync হচ্ছে…') : t('এখনই sync করুন')),
      isFolder
        ? h('button', { disabled: syncBusy || null, onclick: async () => {
          try {
            await folderBackupNow();
            toast(t('লোকাল ফোল্ডারে ব্যাকআপ রাখা হয়েছে'), 'ok');
          } catch (e) { handleError(e); }
          renderFolderCard();
        } }, icon('download'), t('এখনই ব্যাকআপ'))
        : h('button', { onclick: linkSyncFolder }, icon('folder'), t('ফোল্ডার বাছুন')),
      isFolder ? h('button', { disabled: syncBusy || null, onclick: () => openRestore('folder') }, icon('history'), t('ব্যাকআপগুলো')) : '',
      h('button', { class: 'danger', onclick: async () => {
        if (!confirm(t('এই কম্পিউটারে ফোল্ডার sync বন্ধ করবেন? ফোল্ডারের ফাইল ও ব্যাকআপ মুছবে না, আর এখানকার vault যেমন আছে থাকবে।'))) return;
        await idbSet('syncHandle', undefined);
        await chrome.storage.local.remove(FOLDER_STATE);
        syncLast = null;
        renderSync();
      } }, t('Disconnect')),
    ],
  });
}

export function renderSync() {
  renderCloud();
  renderFolderCard();
}
