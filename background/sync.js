// Folder sync, Google Drive sync and backups, automatic backups.
// Split out of service-worker.js; see that file for how the pieces fit.
import { googleConfigured, googleSignOut, googleToken, redirectUrl } from '../lib/cloud/auth.js';
import { backupDue } from '../lib/cloud/backups.js';
import { createGoogleDrive } from '../lib/cloud/gdrive.js';
import { syncWith } from '../lib/cloud/sync.js';
import { importDataKey, toB64 } from '../lib/crypto.js';
import { mergeMeta } from '../lib/family.js';
import { checkVersion } from '../lib/migrate.js';
import { SYNC_FORMAT, differs, mergeData, newerKeys } from '../lib/sync.js';
import { readData, unlockWithPassword, writeEntries } from '../lib/vault.js';
import { AUTO_BACKUPS_KEPT, BACKUP_ALARM, CLOUD_ALARM, CLOUD_SOON_ALARM, VaultError, getSession, getSettings, localGet, localSet, readTrash, requireSession, serial, session, startSession, touch, withLockout, writeTrash } from './core.js';
import { refreshBadge } from './health.js';

// ---------- folder sync (file read/written by the vault page) ----------

export function syncFile(record) {
  return { format: SYNC_FORMAT, version: 1, savedAt: new Date().toISOString(), record };
}

export function checkSyncFile(file) {
  if (file?.format !== SYNC_FORMAT || !file.record?.password || !file.record?.data) throw new VaultError('SYNC_FORMAT');
  checkVersion(file.record);
  return file.record;
}

/** Merge a sync file (same vault, same data key) into the open vault. Returns { file } when the file must be rewritten. */
export async function mergeSyncFile(s, file) {
  const remoteRecord = checkSyncFile(file);
  let remote;
  try { remote = await readData(remoteRecord, s.key); } catch { throw new VaultError('SYNC_OTHER_VAULT'); }
  const localRecord = await localGet('vault');
  const local = { entries: s.entries, deleted: s.deleted || [] };
  const merged = mergeData(local, remote);
  const meta = mergeMeta(s.meta, remote.meta);
  const metaSig = (m) => JSON.stringify([m?.identity?.publicKey || '', (m?.families || []).map((f) => `${f.id}:${f.updatedAt}`).sort()]);
  const keys = newerKeys(localRecord, remoteRecord);
  const keysFromRemote = keys === remoteRecord && keys !== localRecord;
  const localChanged = differs(local, merged) || metaSig(s.meta) !== metaSig(meta);
  if (localChanged || keysFromRemote) {
    const base = keysFromRemote
      ? { ...localRecord, password: remoteRecord.password, recovery: remoteRecord.recovery, emergency: remoteRecord.emergency, keysUpdatedAt: remoteRecord.keysUpdatedAt }
      : localRecord;
    if (!base.emergency) delete base.emergency;
    await localSet('vault', await writeEntries(base, s.key, merged.entries, merged.deleted, meta));
    s.entries = merged.entries;
    s.deleted = merged.deleted;
    s.meta = meta;
    setTimeout(refreshBadge, 0);
  }
  const remoteStale = differs(remote, merged) || metaSig(remote.meta) !== metaSig(meta)
    || (Number(localRecord.keysUpdatedAt) || 0) > (Number(remoteRecord.keysUpdatedAt) || 0);
  await localSet('syncState', { at: Date.now() });
  return {
    file: remoteStale ? syncFile(await localGet('vault')) : null,
    localChanged,
    keysFromRemote,
    count: merged.entries.length,
  };
}

/**
 * Join another computer's vault from its sync file: this vault's items are merged into it,
 * and from now on its master password and recovery key are used here too.
 */
export async function joinSyncFile(s, file, password) {
  const remoteRecord = checkSyncFile(file);
  const raw = await withLockout(() => unlockWithPassword(remoteRecord, String(password ?? '')));
  const remoteKey = await importDataKey(raw);
  const remote = await readData(remoteRecord, remoteKey);
  const merged = mergeData(remote, { entries: s.entries, deleted: [] });
  const record = await writeEntries({ ...remoteRecord }, remoteKey, merged.entries, merged.deleted, mergeMeta(remote.meta, s.meta));
  const trash = await readTrash(s); // re-encrypted below with the joined vault's key
  await localSet('vault', record);
  await startSession(raw, record);
  await writeTrash(session, trash);
  await localSet('syncState', { at: Date.now() });
  return { file: syncFile(record), count: merged.entries.length };
}

// ---------- cloud sync + backups (Google Drive) ----------
// The service worker talks to the cloud itself, on an alarm, so sync no longer needs the
// vault page to be open. Only already-encrypted files leave this computer. The merge runs
// in the one-at-a-time queue; the network calls run outside it so the popup never waits.

export const CLOUD_PERIOD_MIN = 5;

export async function cloudState() {
  return (await localGet('cloud')) || null;
}

export async function setCloudState(patch) {
  const cur = await cloudState();
  if (!cur) return null;
  const next = { ...cur, ...patch };
  await localSet('cloud', next);
  return next;
}

export function cloudDrive({ interactive = false, loginHint = '' } = {}) {
  return createGoogleDrive({
    getToken: ({ refresh }) => googleToken({ interactive, refresh, loginHint }),
  });
}

export async function scheduleCloud() {
  if (await cloudState()) {
    if (!(await chrome.alarms.get(CLOUD_ALARM))) await chrome.alarms.create(CLOUD_ALARM, { delayInMinutes: 0.5, periodInMinutes: CLOUD_PERIOD_MIN });
  } else {
    await chrome.alarms.clear(CLOUD_ALARM);
    await chrome.alarms.clear(CLOUD_SOON_ALARM);
  }
}

/** A change was saved: sync it out shortly (alarms cannot fire sooner than 30 s). */
export function cloudSoon() {
  cloudState().then((c) => c && chrome.alarms.create(CLOUD_SOON_ALARM, { delayInMinutes: 0.5 })).catch(() => {});
}

export let cloudRun = null;
/** One cloud run at a time; a second caller waits for the running one. */
export function cloudSync(opts) {
  if (!cloudRun) cloudRun = runCloudSync(opts).finally(() => { cloudRun = null; });
  return cloudRun;
}

export async function runCloudSync({ interactive = false, forceBackup = false } = {}) {
  const conn = await cloudState();
  if (!conn) return null;
  const drive = cloudDrive({ interactive, loginHint: conn.email });
  const patch = {};
  try {
    if (await getSession()) {
      const r = await syncWith(drive, (remoteFile) => serial(async () => {
        const s = await getSession();
        if (!s) throw new VaultError('LOCKED');
        if (!remoteFile) return { file: syncFile(await localGet('vault')), localChanged: false };
        return mergeSyncFile(s, remoteFile);
      }));
      patch.rev = r.rev;
      if (r.localChanged) patch.pulledAt = Date.now();
      patch.lastSyncAt = Date.now();
    }
    if (forceBackup || backupDue(conn.lastBackupAt)) {
      const record = await localGet('vault');
      if (record) {
        const b = await drive.writeBackup(backupFile(record));
        patch.lastBackupAt = Date.now();
        patch.lastBackupName = b.name;
        patch.backupCount = b.count;
        await localSet('lastBackupAt', patch.lastBackupAt);
      }
    }
    patch.error = null;
    patch.needsJoin = false;
  } catch (e) {
    const code = e.code || e.message || 'ERROR';
    if (code === 'LOCKED') return cloudState(); // locked in the middle: try again later
    patch.error = code;
    patch.errorAt = Date.now();
    patch.needsJoin = code === 'SYNC_OTHER_VAULT';
    if (interactive && !patch.needsJoin) { await setCloudState(patch); throw e; } // needsJoin: the page offers to join
  }
  return setCloudState(patch);
}

export function cloudView(c) {
  return {
    configured: googleConfigured(),
    redirectUrl: redirectUrl(),
    connected: !!c,
    ...(c ? {
      provider: c.provider, email: c.email || '', lastSyncAt: c.lastSyncAt || 0, lastBackupAt: c.lastBackupAt || 0,
      lastBackupName: c.lastBackupName || '', backupCount: c.backupCount || 0,
      error: c.error || null, errorAt: c.errorAt || 0, needsJoin: !!c.needsJoin, pulledAt: c.pulledAt || 0,
    } : {}),
  };
}

// Run outside the one-at-a-time queue (they wait on the network and on Google's sign-in window).
export const cloudHandlers = {
  async 'cloud:status'() {
    return cloudView(await cloudState());
  },

  /** Sign in to Google (a window opens) and turn on cloud sync + daily backups. */
  async 'cloud:connect'() {
    await requireSession();
    if (!googleConfigured()) throw new VaultError('CLOUD_NOT_CONFIGURED');
    const drive = cloudDrive({ interactive: true });
    await googleToken({ interactive: true, refresh: true });
    const email = await drive.account();
    await localSet('cloud', { provider: 'gdrive', email, connectedAt: Date.now() });
    await scheduleCloud();
    return cloudView(await cloudSync({ interactive: true, forceBackup: true }));
  },

  async 'cloud:sync'() {
    await requireSession();
    const c = await cloudSync({ interactive: true });
    await touch();
    return cloudView(c);
  },

  async 'cloud:backupNow'() {
    return cloudView(await cloudSync({ interactive: true, forceBackup: true }));
  },

  /** The cloud holds another computer's vault: join it (its master password from now on). */
  async 'cloud:join'({ password }) {
    await requireSession();
    const conn = await cloudState();
    if (!conn) throw new VaultError('CLOUD_NOT_CONNECTED');
    const drive = cloudDrive({ interactive: true, loginHint: conn.email });
    const remote = await drive.read();
    if (!remote) throw new VaultError('NOT_FOUND');
    const r = await serial(async () => joinSyncFile(await requireSession(), remote.file, password));
    const rev = await drive.write(r.file, remote.rev);
    await setCloudState({ rev, lastSyncAt: Date.now(), error: null, needsJoin: false, pulledAt: Date.now() });
    return { count: r.count, ...cloudView(await cloudState()) };
  },

  async 'cloud:backups'() {
    await requireSession();
    const conn = await cloudState();
    if (!conn) throw new VaultError('CLOUD_NOT_CONNECTED');
    const list = await cloudDrive({ interactive: true, loginHint: conn.email }).listBackups();
    return { backups: list.map((f) => ({ id: f.id, name: f.name, size: Number(f.size) || 0, modifiedTime: f.modifiedTime })) };
  },

  /** Download one cloud backup; the page restores it with importBackup (asks its master password). */
  async 'cloud:readBackup'({ id }) {
    await requireSession();
    const conn = await cloudState();
    if (!conn) throw new VaultError('CLOUD_NOT_CONNECTED');
    return { backup: await cloudDrive({ interactive: true, loginHint: conn.email }).readBackup(String(id)) };
  },

  /**
   * The vault as a backup file, for the page's local-folder backups. Works while locked:
   * the record is already encrypted with the master password.
   */
  async 'cloud:backupFile'() {
    const record = await localGet('vault');
    if (!record) throw new VaultError('NO_VAULT');
    return { backup: backupFile(record) };
  },

  /** The page wrote a backup somewhere SecureVault cannot see (the local folder). */
  async 'cloud:backedUp'({ auto }) {
    const now = Date.now();
    await chrome.storage.local.set(auto ? { lastBackupAt: now, lastAutoBackupAt: now } : { lastBackupAt: now });
    return {};
  },

  /** Stop cloud sync on this computer. The files stay in Drive. */
  async 'cloud:disconnect'() {
    await chrome.storage.local.remove('cloud');
    await googleSignOut();
    await scheduleCloud();
    return cloudView(null);
  },
};

// ---------- automatic backups ----------
// The vault record is already encrypted with the master password, so a backup can be
// written while the vault is locked. Files go to Downloads/SecureVault/; only the newest
// AUTO_BACKUPS_KEPT made by SecureVault are kept.

export function backupFile(record, count = null) {
  return { format: 'securevault-backup', version: 1, exportedAt: new Date().toISOString(), count, vault: record };
}

export async function scheduleAutoBackup(checkNow = false) {
  const { autoBackupDays } = await getSettings();
  if (!autoBackupDays) { await chrome.alarms.clear(BACKUP_ALARM); return; }
  const existing = await chrome.alarms.get(BACKUP_ALARM);
  if (!existing) await chrome.alarms.create(BACKUP_ALARM, { delayInMinutes: 1, periodInMinutes: 6 * 60 });
  if (checkNow) await autoBackup();
}

export async function autoBackup({ force = false } = {}) {
  const { autoBackupDays, autoBackupTo = 'downloads' } = await getSettings();
  if (!autoBackupDays && !force) return false;
  if (autoBackupTo === 'folder') return false; // the SecureVault page writes those (File System Access)
  const record = await localGet('vault');
  if (!record) return false;
  const last = (await localGet('lastAutoBackupAt')) || 0;
  if (!force && Date.now() - last < autoBackupDays * 24 * 60 * 60 * 1000) return false;
  if (autoBackupTo === 'gdrive') return autoBackupToDrive(record);
  if (!chrome.downloads) return false;
  const text = JSON.stringify(backupFile(record));
  // A service worker has no URL.createObjectURL; Firefox's background page has (and refuses data: URLs).
  const url = typeof URL.createObjectURL === 'function'
    ? URL.createObjectURL(new Blob([text], { type: 'application/json' }))
    : `data:application/json;base64,${toB64(new TextEncoder().encode(text))}`;
  const id = await chrome.downloads.download({
    url, filename: `SecureVault/securevault-backup-${new Date().toISOString().slice(0, 10)}.svault`,
    saveAs: false, conflictAction: 'uniquify',
  });
  if (url.startsWith('blob:')) setTimeout(() => URL.revokeObjectURL(url), 60000);
  const now = Date.now();
  await chrome.storage.local.set({ lastAutoBackupAt: now, lastBackupAt: now });
  const ids = [id, ...((await localGet('autoBackupIds')) || [])];
  for (const old of ids.slice(AUTO_BACKUPS_KEPT)) {
    await chrome.downloads.removeFile(old).catch(() => {});
    await chrome.downloads.erase({ id: old }).catch(() => {});
  }
  await localSet('autoBackupIds', ids.slice(0, AUTO_BACKUPS_KEPT));
  return true;
}

/** Automatic backup into Google Drive's dated backups (same 30 days + 12 months rotation). */
export async function autoBackupToDrive(record) {
  const conn = await cloudState();
  if (!conn) return false;
  try {
    const b = await cloudDrive({ loginHint: conn.email }).writeBackup(backupFile(record));
    const now = Date.now();
    await chrome.storage.local.set({ lastAutoBackupAt: now, lastBackupAt: now });
    await setCloudState({ lastBackupAt: now, lastBackupName: b.name, backupCount: b.count });
    return true;
  } catch (e) {
    await setCloudState({ error: e.code || 'ERROR', errorAt: Date.now() });
    return false;
  }
}

// A Chrome service worker has no clipboard; an offscreen document does the wipe.
// (Firefox has no offscreen API, but its background page can write the clipboard itself.)
export async function clearClipboard() {
  if (!chrome.offscreen) {
    try { await navigator.clipboard.writeText(''); } catch { /* nothing to clear */ }
    return;
  }
  try {
    if (!(await chrome.offscreen.hasDocument())) {
      await chrome.offscreen.createDocument({
        url: 'offscreen/offscreen.html',
        reasons: ['CLIPBOARD'],
        justification: 'Clear a copied password from the clipboard',
      });
    }
    await chrome.runtime.sendMessage({ type: 'offscreen:clear' });
  } catch { /* nothing to clear */ } finally {
    chrome.offscreen.closeDocument().catch(() => {});
  }
}
