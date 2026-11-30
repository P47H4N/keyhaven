// "Local folder" storage: a folder on this computer (often the Google Drive / OneDrive /
// Dropbox desktop app's folder, which carries it to the other computers). Uses the File
// System Access API, so it runs in the SecureVault page, not in the service worker.
//
//   <folder>/securevault-sync.svault           the sync file
//   <folder>/SecureVault backups/backup-YYYY-MM-DD.svault   dated backups (30 days + 12 months)
//
// Same interface as lib/cloud/gdrive.js, so lib/cloud/sync.js works with both.
// Older versions linked a single file instead of a folder: createFileProvider() keeps those
// working (sync only, no dated backups).

import { backupDay, backupName, backupsToDelete } from './backups.js';
import { cloudError } from './gdrive.js';

export const FOLDER_SYNC_NAME = 'securevault-sync.svault';
export const FOLDER_BACKUP_DIR = 'SecureVault backups';

function fsError(e) {
  if (e?.code) return e;
  if (e?.name === 'NotAllowedError' || e?.name === 'SecurityError') return cloudError('SYNC_PERMISSION');
  if (e?.name === 'NotFoundError') return cloudError('FOLDER_GONE');
  if (e?.name === 'QuotaExceededError') return cloudError('FOLDER_FULL');
  return cloudError('FOLDER_ERROR');
}

const revOf = (f) => ({ lastModified: f.lastModified, size: f.size });
const sameRev = (a, b) => a.lastModified === b.lastModified && a.size === b.size;

async function readJson(handle) {
  const f = await handle.getFile();
  const text = await f.text();
  if (!text.trim()) return { file: null, f };
  try { return { file: JSON.parse(text), f }; } catch { throw cloudError('SYNC_FORMAT'); }
}

async function put(handle, obj) {
  const w = await handle.createWritable();
  try {
    await w.write(JSON.stringify(obj));
    await w.close();
  } catch (e) {
    await w.abort?.().catch(() => {});
    throw e;
  }
}

/** Read/write with a check that nobody else wrote the file since `rev`. */
function fileSync(getHandle) {
  return {
    async read() {
      try {
        const h = await getHandle(false);
        if (!h) return null;
        const { file, f } = await readJson(h);
        return file ? { file, rev: revOf(f) } : null;
      } catch (e) { throw fsError(e); }
    },
    async write(obj, rev) {
      try {
        const h = await getHandle(true);
        const f = await h.getFile();
        if (rev ? !sameRev(revOf(f), rev) : f.size > 0) throw cloudError('CLOUD_CONFLICT');
        await put(h, obj);
        return revOf(await h.getFile());
      } catch (e) { throw fsError(e); }
    },
  };
}

export function createFolderProvider(dir) {
  async function child(parent, name, create) {
    try { return await parent.getFileHandle(name, { create }); } catch (e) {
      if (!create && (e?.name === 'NotFoundError' || e?.name === 'TypeMismatchError')) return null;
      throw e;
    }
  }
  async function backupsDir(create) {
    try { return await dir.getDirectoryHandle(FOLDER_BACKUP_DIR, { create }); } catch (e) {
      if (!create && e?.name === 'NotFoundError') return null;
      throw e;
    }
  }

  return {
    id: 'folder',
    kind: 'folder',
    name: dir.name,
    canBackup: true,
    ...fileSync((create) => child(dir, FOLDER_SYNC_NAME, create)),

    async listBackups() {
      try {
        const d = await backupsDir(false);
        if (!d) return [];
        const out = [];
        for await (const [name, h] of d.entries()) {
          if (h.kind !== 'file' || !backupDay(name)) continue;
          const f = await h.getFile();
          out.push({ id: name, name, size: f.size, modifiedTime: new Date(f.lastModified).toISOString() });
        }
        return out.sort((a, b) => b.name.localeCompare(a.name));
      } catch (e) { throw fsError(e); }
    },

    /** Save today's backup (replacing an earlier one from today) and delete old ones. */
    async writeBackup(obj, date = new Date()) {
      const name = backupName(date);
      try {
        const d = await backupsDir(true);
        await put(await d.getFileHandle(name, { create: true }), obj);
      } catch (e) { throw fsError(e); }
      const list = await this.listBackups();
      const old = backupsToDelete(list);
      const d = await backupsDir(false);
      for (const f of old) await d.removeEntry(f.name).catch(() => {});
      return { name, count: list.length - old.length };
    },

    async readBackup(id) {
      if (!backupDay(id)) throw cloudError('CLOUD_NOT_FOUND');
      try {
        const d = await backupsDir(false);
        const h = d && await child(d, id, false);
        if (!h) throw cloudError('CLOUD_NOT_FOUND');
        const { file } = await readJson(h);
        if (!file) throw cloudError('SYNC_FORMAT');
        return file;
      } catch (e) { throw fsError(e); }
    },
  };
}

/** A single linked sync file (how older versions worked): sync only. */
export function createFileProvider(handle) {
  return {
    id: 'folder',
    kind: 'file',
    name: handle.name,
    canBackup: false,
    ...fileSync(async () => handle),
    async listBackups() { return []; },
    async writeBackup() { throw cloudError('FOLDER_NO_BACKUPS'); },
    async readBackup() { throw cloudError('CLOUD_NOT_FOUND'); },
  };
}

/** The provider for whatever handle is stored (a folder or, from older versions, a file). */
export function folderProviderFor(handle) {
  if (!handle) return null;
  return handle.kind === 'directory' ? createFolderProvider(handle) : createFileProvider(handle);
}
