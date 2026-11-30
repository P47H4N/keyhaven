// Google Drive storage for SecureVault: the encrypted sync file and the dated backups live
// in Drive's hidden "appDataFolder" (scope drive.appdata), which only SecureVault can see.
// Every file is already encrypted with the vault key / master password before it gets here.
//
// `getToken({ refresh })` returns an OAuth access token; `fetchFn` is injectable for tests.

import { backupName, backupsToDelete } from './backups.js';

export const SYNC_NAME = 'vault.svault';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';

export const cloudError = (code, extra) => Object.assign(new Error(code), { code, extra });

export function createGoogleDrive({ getToken, fetchFn = (input, init) => fetch(input, init) }) {
  async function call(url, init = {}, { raw = false } = {}) {
    let token = await getToken({ refresh: false });
    for (let attempt = 0; ; attempt++) {
      let res;
      try {
        res = await fetchFn(url, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${token}` } });
      } catch {
        throw cloudError('CLOUD_OFFLINE');
      }
      if (res.status === 401 && attempt === 0) { token = await getToken({ refresh: true }); continue; }
      if (res.status === 401 || res.status === 403) throw cloudError(res.status === 403 ? 'CLOUD_FORBIDDEN' : 'CLOUD_NEEDS_SIGNIN');
      if (res.status === 404) throw cloudError('CLOUD_NOT_FOUND');
      if (res.status === 429 || res.status >= 500) throw cloudError('CLOUD_BUSY');
      if (!res.ok) throw cloudError('CLOUD_ERROR', { status: res.status });
      if (raw) return res;
      return res.status === 204 ? null : res.json();
    }
  }

  const q = (s) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

  async function find(name) {
    const params = new URLSearchParams({
      spaces: 'appDataFolder',
      q: `name = '${q(name)}' and trashed = false`,
      fields: 'files(id,name,version,modifiedTime)',
      orderBy: 'modifiedTime desc',
      pageSize: '10',
    });
    const r = await call(`${API}/files?${params}`);
    return r.files?.[0] || null;
  }

  async function download(id) {
    const res = await call(`${API}/files/${encodeURIComponent(id)}?alt=media`, {}, { raw: true });
    const text = await res.text();
    try { return JSON.parse(text); } catch { throw cloudError('SYNC_FORMAT'); }
  }

  async function create(name, obj) {
    const boundary = `sv${crypto.randomUUID().replace(/-/g, '')}`;
    const body = [
      `--${boundary}`, 'Content-Type: application/json; charset=UTF-8', '',
      JSON.stringify({ name, parents: ['appDataFolder'], mimeType: 'application/json' }),
      `--${boundary}`, 'Content-Type: application/json', '',
      JSON.stringify(obj),
      `--${boundary}--`, '',
    ].join('\r\n');
    return call(`${UPLOAD}/files?uploadType=multipart&fields=id,version`, {
      method: 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body,
    });
  }

  async function overwrite(id, obj) {
    return call(`${UPLOAD}/files/${encodeURIComponent(id)}?uploadType=media&fields=id,version`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(obj),
    });
  }

  async function meta(id) {
    return call(`${API}/files/${encodeURIComponent(id)}?fields=id,version`);
  }

  return {
    id: 'gdrive',

    /** The signed-in Google account's e-mail (shown on the Sync page). */
    async account() {
      try {
        const r = await call(`${API}/about?fields=user(emailAddress)`);
        return r.user?.emailAddress || '';
      } catch { return ''; }
    },

    /** The sync file: { file, rev } or null when there is none yet. */
    async read() {
      const f = await find(SYNC_NAME);
      if (!f) return null;
      return { file: await download(f.id), rev: { id: f.id, version: String(f.version) } };
    },

    /**
     * Write the sync file. `rev` is what read() returned (null = there was none). When the
     * file changed since then (another computer wrote it), throws CLOUD_CONFLICT so the
     * caller reads and merges again. Drive has no atomic compare-and-swap; checking the
     * version right before the write keeps the window to a moment.
     */
    async write(obj, rev) {
      if (!rev) {
        if (await find(SYNC_NAME)) throw cloudError('CLOUD_CONFLICT');
        const r = await create(SYNC_NAME, obj);
        return { id: r.id, version: String(r.version) };
      }
      let now;
      try { now = await meta(rev.id); } catch (e) {
        if (e.code === 'CLOUD_NOT_FOUND') throw cloudError('CLOUD_CONFLICT');
        throw e;
      }
      if (String(now.version) !== String(rev.version)) throw cloudError('CLOUD_CONFLICT');
      const r = await overwrite(rev.id, obj);
      return { id: r.id, version: String(r.version) };
    },

    async listBackups() {
      const out = [];
      let pageToken = '';
      do {
        const params = new URLSearchParams({
          spaces: 'appDataFolder',
          q: "name contains 'backup-' and trashed = false",
          fields: 'nextPageToken,files(id,name,size,modifiedTime)',
          pageSize: '100',
        });
        if (pageToken) params.set('pageToken', pageToken);
        const r = await call(`${API}/files?${params}`);
        out.push(...(r.files || []));
        pageToken = r.nextPageToken || '';
      } while (pageToken);
      return out.sort((a, b) => b.name.localeCompare(a.name));
    },

    /** Save today's backup (replacing an earlier one from today) and delete old ones. */
    async writeBackup(obj, date = new Date()) {
      const name = backupName(date);
      const existing = await find(name);
      if (existing) await overwrite(existing.id, obj); else await create(name, obj);
      const list = await this.listBackups();
      const old = backupsToDelete(list);
      for (const f of old) {
        await call(`${API}/files/${encodeURIComponent(f.id)}`, { method: 'DELETE' }).catch(() => {});
      }
      return { name, count: list.length - old.length };
    },

    async readBackup(id) {
      return download(id);
    },
  };
}
