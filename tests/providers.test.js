// Storage providers (Google Drive, local folder) against in-memory fakes, the conflict
// retry in lib/cloud/sync.js, and dated-backup rotation through each provider.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFolderProvider, createFileProvider, folderProviderFor, FOLDER_SYNC_NAME, FOLDER_BACKUP_DIR } from '../lib/cloud/folder.js';
import { createGoogleDrive } from '../lib/cloud/gdrive.js';
import { syncWith, SYNC_ATTEMPTS } from '../lib/cloud/sync.js';
import { backupName, KEEP_DAILY, KEEP_MONTHLY } from '../lib/cloud/backups.js';

const DAY = 24 * 60 * 60 * 1000;
const domErr = (name) => Object.assign(new Error(name), { name });

// ---- a fake File System Access folder ----

let clock = 1_000;
function fakeFile(name) {
  const f = { kind: 'file', name, text: '', lastModified: clock++ };
  return {
    kind: 'file',
    name,
    _f: f,
    async getFile() {
      const { text, lastModified } = f;
      return { name, size: text.length, lastModified, text: async () => text };
    },
    async createWritable() {
      let buf = '';
      return {
        async write(s) { buf += s; },
        async close() { f.text = buf; f.lastModified = clock++; },
        async abort() {},
      };
    },
    async queryPermission() { return 'granted'; },
    async requestPermission() { return 'granted'; },
  };
}
function fakeDir(name = 'My Drive') {
  const kids = new Map();
  return {
    kind: 'directory',
    name,
    kids,
    async getFileHandle(n, { create = false } = {}) {
      const k = kids.get(n);
      if (k && k.kind !== 'file') throw domErr('TypeMismatchError');
      if (k) return k;
      if (!create) throw domErr('NotFoundError');
      const f = fakeFile(n);
      kids.set(n, f);
      return f;
    },
    async getDirectoryHandle(n, { create = false } = {}) {
      const k = kids.get(n);
      if (k && k.kind !== 'directory') throw domErr('TypeMismatchError');
      if (k) return k;
      if (!create) throw domErr('NotFoundError');
      const d = fakeDir(n);
      kids.set(n, d);
      return d;
    },
    async removeEntry(n) { if (!kids.delete(n)) throw domErr('NotFoundError'); },
    async *entries() { yield* kids.entries(); },
    async queryPermission() { return 'granted'; },
    async requestPermission() { return 'granted'; },
  };
}

// ---- a fake Google Drive (only what gdrive.js calls) ----

function fakeDriveFetch() {
  const files = new Map();
  let next = 1;
  const json = (o, status = 200) => ({ ok: status < 300, status, json: async () => o, text: async () => JSON.stringify(o) });
  async function fetchFn(url, init = {}) {
    const u = new URL(url);
    const m = init.method || 'GET';
    if (u.pathname === '/drive/v3/files' && m === 'GET') {
      const q = u.searchParams.get('q');
      const name = /name = '([^']+)'/.exec(q)?.[1];
      const list = [...files].filter(([, f]) => (name ? f.name === name : f.name.includes('backup-')))
        .map(([id, f]) => ({ id, name: f.name, version: f.version, size: String(f.body.length) }));
      return json({ files: list });
    }
    if (u.pathname === '/upload/drive/v3/files' && m === 'POST') {
      const parts = init.body.split('\r\n');
      const id = `id${next++}`;
      files.set(id, { name: JSON.parse(parts[3]).name, version: 1, body: parts[7] });
      return json({ id, version: '1' });
    }
    const id = decodeURIComponent(u.pathname.split('/').pop());
    const f = files.get(id);
    if (!f) return json({}, 404);
    if (m === 'PATCH') { f.body = init.body; f.version += 1; return json({ id, version: String(f.version) }); }
    if (m === 'DELETE') { files.delete(id); return json(null, 204); }
    if (u.searchParams.get('alt') === 'media') return { ok: true, status: 200, text: async () => f.body };
    return json({ id, version: String(f.version) });
  }
  return { files, fetchFn };
}

// Two "computers" looking at the same storage.
const PROVIDERS = {
  'local folder': () => {
    const dir = fakeDir();
    return { a: createFolderProvider(dir), b: createFolderProvider(dir), dir };
  },
  'google drive': () => {
    const fake = fakeDriveFetch();
    const mk = () => createGoogleDrive({ getToken: async () => 't', fetchFn: fake.fetchFn });
    return { a: mk(), b: mk(), fake };
  },
};

for (const [label, make] of Object.entries(PROVIDERS)) {
  test(`${label}: read/write with revision check`, async () => {
    const { a, b } = make();
    assert.equal(await a.read(), null);
    const rev1 = await a.write({ n: 1 }, null);
    assert.deepEqual((await b.read()).file, { n: 1 });
    await assert.rejects(b.write({ n: 'b' }, null), { code: 'CLOUD_CONFLICT' }, 'created after we saw none');
    const seen = await b.read();
    await a.write({ n: 2 }, rev1);
    await assert.rejects(b.write({ n: 'b' }, seen.rev), { code: 'CLOUD_CONFLICT' }, 'stale revision');
    const fresh = await b.read();
    await b.write({ n: 3 }, fresh.rev);
    assert.deepEqual((await a.read()).file, { n: 3 });
  });

  test(`${label}: dated backups, one per day, rotated`, async () => {
    const { a } = make();
    const start = Date.UTC(2025, 0, 1);
    const days = 400;
    for (let i = 0; i < days; i++) await a.writeBackup({ day: i }, new Date(start + i * DAY));
    await a.writeBackup({ day: 'again' }, new Date(start + (days - 1) * DAY));
    const list = await a.listBackups();
    assert.equal(new Set(list.map((f) => f.name)).size, list.length, 'one file per day');
    assert.equal(list[0].name, backupName(start + (days - 1) * DAY), 'newest first');
    assert.ok(list.length <= KEEP_DAILY + KEEP_MONTHLY, `kept ${list.length}`);
    assert.ok(list.length >= KEEP_DAILY + KEEP_MONTHLY - 2, `kept ${list.length}`);
    for (let i = 0; i < KEEP_DAILY; i++) assert.ok(list.some((f) => f.name === backupName(start + (days - 1 - i) * DAY)), `day -${i} kept`);
    assert.deepEqual(await a.readBackup(list[0].id), { day: 'again' });
    assert.equal(await a.read(), null, 'backups never touch the sync file');
  });
}

test('local folder: layout on disk', async () => {
  const { a, dir } = PROVIDERS['local folder']();
  await a.write({ s: 1 }, null);
  await a.writeBackup({ b: 1 }, new Date(Date.UTC(2026, 10, 29)));
  assert.ok(dir.kids.has(FOLDER_SYNC_NAME));
  const bdir = dir.kids.get(FOLDER_BACKUP_DIR);
  assert.equal(bdir.kind, 'directory');
  assert.deepEqual([...bdir.kids.keys()], ['backup-2026-11-29.svault']);
});

test('local folder: unrelated files are never listed or deleted', async () => {
  const { a, dir } = PROVIDERS['local folder']();
  const bdir = await dir.getDirectoryHandle(FOLDER_BACKUP_DIR, { create: true });
  await bdir.getFileHandle('my notes.txt', { create: true });
  for (let i = 0; i < 60; i++) await a.writeBackup({ i }, new Date(Date.UTC(2026, 0, 1) + i * DAY));
  assert.ok(bdir.kids.has('my notes.txt'));
  assert.ok((await a.listBackups()).every((f) => f.name.startsWith('backup-')));
  await assert.rejects(a.readBackup('../vault.svault'), { code: 'CLOUD_NOT_FOUND' });
});

test('local folder: a broken sync file and file-system errors get clear codes', async () => {
  const dir = fakeDir();
  const h = await dir.getFileHandle(FOLDER_SYNC_NAME, { create: true });
  h._f.text = '{not json';
  await assert.rejects(createFolderProvider(dir).read(), { code: 'SYNC_FORMAT' });
  const denied = { ...dir, name: 'x', getFileHandle: async () => { throw domErr('NotAllowedError'); } };
  await assert.rejects(createFolderProvider(denied).read(), { code: 'SYNC_PERMISSION' });
  const gone = { ...dir, name: 'x', getFileHandle: async (n, o) => { if (o?.create) throw domErr('NotFoundError'); throw domErr('NotFoundError'); } };
  assert.equal(await createFolderProvider(gone).read(), null, 'no sync file yet');
  await assert.rejects(createFolderProvider(gone).write({}, null), { code: 'FOLDER_GONE' });
});

test('older linked sync file: sync works, dated backups do not', async () => {
  const handle = fakeFile('securevault-sync.svault');
  const p = folderProviderFor(handle);
  assert.equal(p.kind, 'file');
  assert.equal(p.canBackup, false);
  const rev = await p.write({ n: 1 }, null);
  assert.deepEqual((await p.read()).file, { n: 1 });
  await p.write({ n: 2 }, rev);
  await assert.rejects(p.writeBackup({}), { code: 'FOLDER_NO_BACKUPS' });
  assert.deepEqual(await p.listBackups(), []);
  assert.equal(folderProviderFor(fakeDir()).kind, 'folder');
  assert.equal(createFileProvider(handle).name, 'securevault-sync.svault');
});

// ---- syncWith: conflict retry ----

test('syncWith: another computer writes between read and write → read, merge and write again', async () => {
  const { a, b } = PROVIDERS['local folder']();
  await a.write({ items: ['x'] }, null);
  let merges = 0;
  const merge = async (remote) => {
    merges++;
    // The other computer saves while this one is merging (only the first time).
    if (merges === 1) { const r = await b.read(); await b.write({ items: [...r.file.items, 'from-b'] }, r.rev); }
    return { file: { items: [...new Set([...(remote?.items || []), 'from-a'])] }, localChanged: !!remote };
  };
  const r = await syncWith(a, merge);
  assert.equal(r.attempts, 2);
  assert.equal(merges, 2);
  assert.deepEqual((await a.read()).file.items.sort(), ['from-a', 'from-b', 'x'], 'nothing lost');
});

test('syncWith: gives up after a few conflicts and passes other errors through', async () => {
  let writes = 0;
  const always = {
    read: async () => ({ file: {}, rev: 1 }),
    write: async () => { writes++; throw Object.assign(new Error(), { code: 'CLOUD_CONFLICT' }); },
  };
  await assert.rejects(syncWith(always, async () => ({ file: {} })), { code: 'CLOUD_CONFLICT' });
  assert.equal(writes, SYNC_ATTEMPTS);

  writes = 0;
  const offline = { read: async () => null, write: async () => { writes++; throw Object.assign(new Error(), { code: 'CLOUD_OFFLINE' }); } };
  await assert.rejects(syncWith(offline, async () => ({ file: {} })), { code: 'CLOUD_OFFLINE' });
  assert.equal(writes, 1, 'no retry for anything but a conflict');
});

test('syncWith: first sync creates the file; nothing to write keeps the revision', async () => {
  const { a } = PROVIDERS['google drive']();
  const first = await syncWith(a, async (remote) => { assert.equal(remote, null); return { file: { v: 1 } }; });
  assert.ok(first.rev);
  const second = await syncWith(a, async (remote) => { assert.deepEqual(remote, { v: 1 }); return { file: null, localChanged: false }; });
  assert.deepEqual(second.rev, first.rev);
  assert.equal(second.localChanged, false);
});
