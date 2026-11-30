import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backupName, backupDay, backupDue, backupsToDelete } from '../lib/cloud/backups.js';
import { createGoogleDrive, SYNC_NAME } from '../lib/cloud/gdrive.js';

const DAY = 24 * 60 * 60 * 1000;

test('backup names are one per UTC day', () => {
  assert.equal(backupName(Date.UTC(2026, 10, 29, 23)), 'backup-2026-11-29.khvault');
  assert.equal(backupDay('backup-2026-11-29.khvault'), '2026-11-29');
  assert.equal(backupDay('vault.khvault'), null);
  assert.equal(backupDay('backup-2026-11-29.khvault.exe'), null);
});

test('backupDue: once a day', () => {
  const now = Date.UTC(2026, 10, 29);
  assert.equal(backupDue(0, now), true);
  assert.equal(backupDue(now - DAY + 1000, now), false);
  assert.equal(backupDue(now - DAY, now), true);
});

test('rotation keeps 30 days plus one per month for 12 months', () => {
  const files = [];
  for (let i = 0; i < 400; i++) {
    const d = new Date(Date.UTC(2026, 10, 29) - i * DAY);
    files.push({ id: `f${i}`, name: backupName(d) });
  }
  files.push({ id: 'sync', name: 'vault.khvault' });
  const del = new Set(backupsToDelete(files).map((f) => f.id));
  assert.equal(del.has('sync'), false, 'never touches the sync file');
  const kept = files.filter((f) => !del.has(f.id) && f.id !== 'sync');
  for (let i = 0; i < 30; i++) assert.ok(kept.some((f) => f.id === `f${i}`), `day ${i} kept`);
  const months = new Set(kept.map((f) => backupDay(f.name).slice(0, 7)));
  assert.equal(months.size, 12);
  assert.ok(kept.length <= 30 + 12);
  assert.equal(del.has('f399'), true);
});

test('rotation deletes a duplicate for the same day', () => {
  const del = backupsToDelete([
    { id: 'a', name: 'backup-2026-11-29.khvault' },
    { id: 'b', name: 'backup-2026-11-29.khvault' },
  ]);
  assert.equal(del.length, 1);
});

// ---- Google Drive client against a fake Drive ----

function fakeDrive() {
  const files = new Map(); // id → { name, version, body }
  let next = 1;
  const calls = [];
  let expireOnce = false;
  const json = (o, status = 200) => ({ ok: status < 300, status, json: async () => o, text: async () => JSON.stringify(o) });
  async function fetchFn(url, init = {}) {
    const u = new URL(url);
    calls.push(`${init.method || 'GET'} ${u.pathname}`);
    if (expireOnce && init.headers.Authorization === 'Bearer old') { expireOnce = false; return json({}, 401); }
    const m = init.method || 'GET';
    if (u.pathname === '/drive/v3/files' && m === 'GET') {
      const q = u.searchParams.get('q');
      const name = /name = '([^']+)'/.exec(q)?.[1];
      const list = [...files].filter(([, f]) => (name ? f.name === name : f.name.includes('backup-')))
        .map(([id, f]) => ({ id, name: f.name, version: f.version }));
      return json({ files: list });
    }
    if (u.pathname === '/upload/drive/v3/files' && m === 'POST') {
      const parts = init.body.split('\r\n');
      const metaJson = JSON.parse(parts[3]);
      const id = `id${next++}`;
      files.set(id, { name: metaJson.name, version: 1, body: parts[7] });
      return json({ id, version: '1' });
    }
    const id = decodeURIComponent(u.pathname.split('/').pop());
    const f = files.get(id);
    if (!f) return json({}, 404);
    if (u.pathname.startsWith('/upload/') && m === 'PATCH') {
      f.body = init.body; f.version += 1;
      return json({ id, version: String(f.version) });
    }
    if (m === 'DELETE') { files.delete(id); return json(null, 204); }
    if (u.searchParams.get('alt') === 'media') return { ok: true, status: 200, text: async () => f.body };
    return json({ id, version: String(f.version) });
  }
  return { files, calls, fetchFn, expire() { expireOnce = true; } };
}

test('drive: first write creates the sync file, later writes check the version', async () => {
  const fake = fakeDrive();
  const drive = createGoogleDrive({ getToken: async () => 'tok', fetchFn: fake.fetchFn });
  assert.equal(await drive.read(), null);
  const rev1 = await drive.write({ n: 1 }, null);
  const got = await drive.read();
  assert.deepEqual(got.file, { n: 1 });
  assert.deepEqual(got.rev, rev1);
  const rev2 = await drive.write({ n: 2 }, got.rev);
  assert.notEqual(rev2.version, rev1.version);
  // Another computer wrote meanwhile: the stale rev must be refused.
  await assert.rejects(drive.write({ n: 3 }, rev1), { code: 'CLOUD_CONFLICT' });
  // Someone created the file after we saw none.
  await assert.rejects(drive.write({ n: 4 }, null), { code: 'CLOUD_CONFLICT' });
  assert.equal([...fake.files.values()].filter((f) => f.name === SYNC_NAME).length, 1);
});

test('drive: an expired token is refreshed once', async () => {
  const fake = fakeDrive();
  let refreshed = 0;
  const drive = createGoogleDrive({
    getToken: async ({ refresh }) => { if (refresh) { refreshed++; return 'new'; } return 'old'; },
    fetchFn: fake.fetchFn,
  });
  fake.expire();
  assert.equal(await drive.read(), null);
  assert.equal(refreshed, 1);
});

test('drive: offline and quota errors get their own codes', async () => {
  const offline = createGoogleDrive({ getToken: async () => 't', fetchFn: async () => { throw new TypeError('fetch failed'); } });
  await assert.rejects(offline.read(), { code: 'CLOUD_OFFLINE' });
  const full = createGoogleDrive({ getToken: async () => 't', fetchFn: async () => ({ ok: false, status: 403, json: async () => ({}) }) });
  await assert.rejects(full.read(), { code: 'CLOUD_FORBIDDEN' });
});

test('drive: daily backup replaces today and rotates old ones', async () => {
  const fake = fakeDrive();
  const drive = createGoogleDrive({ getToken: async () => 't', fetchFn: fake.fetchFn });
  const start = Date.UTC(2026, 10, 1);
  for (let i = 0; i < 40; i++) await drive.writeBackup({ day: i }, new Date(start + i * DAY));
  await drive.writeBackup({ day: 'again' }, new Date(start + 39 * DAY));
  const names = [...fake.files.values()].map((f) => f.name);
  assert.equal(new Set(names).size, names.length, 'one file per day');
  assert.ok(names.length <= 30 + 12);
  assert.ok(names.includes(backupName(start + 39 * DAY)));
  const today = [...fake.files.values()].find((f) => f.name === backupName(start + 39 * DAY));
  assert.deepEqual(JSON.parse(today.body), { day: 'again' });
  const list = await drive.listBackups();
  assert.equal(list[0].name, backupName(start + 39 * DAY), 'newest first');
});
