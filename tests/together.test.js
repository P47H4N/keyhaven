import { test } from 'node:test';
import assert from 'node:assert/strict';
import { split, combine } from '../lib/shamir.js';
import { createEmergency, unlockWithCodes, decodeShare, checkCodes, emergencyInfo } from '../lib/emergency.js';
import { packShare, openShare, newPassphrase, shareableEntry } from '../lib/share.js';
import {
  createIdentity, inviteCode, parseInvite, fingerprint, newFamily, addMember, removeMember, openFamily,
  decryptFamilyData, encryptFamilyData, mergeFamily, mergeMeta, memberId,
} from '../lib/family.js';
import { createVault, unlockWithPassword, cleanEntry, tombstone } from '../lib/vault.js';

const FAST = { iterations: 1000, recoveryIterations: 1000 };
const PW = 'correct-horse-battery-7';
const DAY = 86400000;

// ---------- Shamir ----------

test('any K of N shares give the secret back; K-1 do not', () => {
  const secret = crypto.getRandomValues(new Uint8Array(32));
  const shares = split(secret, 5, 3);
  assert.deepEqual([...combine([shares[0], shares[2], shares[4]])], [...secret]);
  assert.deepEqual([...combine([shares[3], shares[1], shares[0]])], [...secret]);
  assert.notDeepEqual([...combine([shares[0], shares[1]])], [...secret]);
});

test('Shamir refuses bad parameters and duplicate shares', () => {
  const s = new Uint8Array([1, 2, 3]);
  assert.throws(() => split(s, 3, 1), /SHAMIR_PARAMS/);
  assert.throws(() => split(s, 2, 3), /SHAMIR_PARAMS/);
  const sh = split(s, 3, 2);
  assert.throws(() => combine([sh[0], sh[0]]), /SHAMIR_PARAMS/);
});

// ---------- emergency access ----------

test('2 of 3 emergency codes open the vault; one code does not', async () => {
  const { record, dataKeyRaw } = await createVault(PW, FAST);
  const { emergency, codes } = await createEmergency(dataKeyRaw, { threshold: 2, total: 3 });
  const rec = { ...record, emergency };
  assert.equal(codes.length, 3);
  assert.ok(codes.every((c) => /^KHE-[A-Z2-7-]+$/.test(c)));
  assert.ok(!JSON.stringify(rec.emergency).includes(codes[0].slice(4, 20))); // codes are not stored

  const raw = await unlockWithCodes(rec, [codes[2], codes[0]]);
  assert.deepEqual([...raw], [...dataKeyRaw]);
  await assert.rejects(unlockWithCodes(rec, [codes[1]]), /SHARE_NOT_ENOUGH/);
  await assert.rejects(unlockWithCodes(rec, [codes[1], codes[1]]), /SHARE_DUPLICATE/);
  assert.deepEqual(emergencyInfo(rec), { enabled: true, threshold: 2, total: 3, createdAt: emergency.createdAt, setId: emergency.setId });
});

test('codes survive spaces and lower case, and typos are caught', () => {
  const c = 'KHE-' + 'A'.repeat(68);
  assert.throws(() => decodeShare(c), /SHARE_TYPO|SHARE_FORMAT/);
  assert.throws(() => decodeShare('hello'), /SHARE_FORMAT/);
});

test('a code from an older set is refused', async () => {
  const { dataKeyRaw } = await createVault(PW, FAST);
  const a = await createEmergency(dataKeyRaw);
  const b = await createEmergency(dataKeyRaw);
  const typed = ` ${a.codes[0].toLowerCase().replace(/-/g, ' ')} `;
  assert.equal(decodeShare(typed).x, 1);
  const r = checkCodes(b.emergency, [typed, b.codes[1]]);
  assert.equal(r.problems[0].code, 'SHARE_OTHER_SET');
  assert.equal(r.have, 1);
});

// ---------- sharing one item ----------

test('a shared item opens with its passphrase and carries only what is needed', async () => {
  const entry = cleanEntry({ title: 'Netflix', url: 'https://netflix.com', username: 'fam@x.com', password: 'Fl1x-pass', collectionId: 'fam1' });
  entry.passwordHistory = [{ password: 'old', changedAt: 1 }];
  const pass = newPassphrase();
  assert.equal(pass.split('-').length, 6);
  const text = await packShare(entry, pass, { from: 'Rakib', iterations: 1000 });
  assert.match(text, /^khshare1:/);
  assert.ok(!text.includes('Fl1x'));
  const got = await openShare(`Here you go: ${text} (call me for the code)`, pass.toUpperCase().replace(/-/g, ' '));
  assert.equal(got.entry.password, 'Fl1x-pass');
  assert.equal(got.from, 'Rakib');
  assert.equal(got.entry.passwordHistory, undefined);
  assert.equal(got.entry.collectionId, undefined);
  assert.equal(got.entry.id, undefined);
  await assert.rejects(openShare(text, 'wrong words here'), /WRONG_PASSPHRASE/);
  await assert.rejects(openShare('nothing', pass), /SHARE_FORMAT/);
});

test('an expired share is refused', async () => {
  const text = await packShare({ type: 'note', title: 'Wi-Fi', note: 'pw' }, 'a-b', { expiresAt: Date.now() - 1, iterations: 1000 });
  await assert.rejects(openShare(text, 'a b'), /SHARE_EXPIRED/);
  assert.deepEqual(Object.keys(shareableEntry({ type: 'note', title: 'x', note: 'y', id: 'z' })).sort(), ['note', 'title', 'type']);
});

// ---------- family vault ----------

test('invite codes round-trip and fingerprints match on both sides', async () => {
  const rina = await createIdentity('Rina Akter');
  const code = inviteCode(rina);
  const got = await parseInvite(`Add me: ${code}`);
  assert.equal(got.name, 'Rina Akter');
  assert.equal(got.publicKey, rina.publicKey);
  assert.deepEqual(await fingerprint(got.publicKey), await fingerprint(rina.publicKey));
  assert.equal((await fingerprint(rina.publicKey)).length, 6);
  await assert.rejects(parseInvite('KHID1:abc'), /INVITE_FORMAT/);
});

test('members can open the family key; others cannot', async () => {
  const me = await createIdentity('Rakib');
  const rina = await createIdentity('Rina');
  const stranger = await createIdentity('X');
  const { file, keyRaw } = await newFamily('Home', me);
  const f2 = await addMember(file, keyRaw, rina);
  assert.equal(f2.members.length, 2);
  assert.deepEqual([...(await openFamily(f2, rina)).keyRaw], [...keyRaw]);
  await assert.rejects(openFamily(f2, stranger), /FAMILY_NOT_MEMBER/);
  await assert.rejects(addMember(f2, keyRaw, rina), /FAMILY_ALREADY_MEMBER/);
  assert.ok(!JSON.stringify(f2).includes(rina.privateJwk.d));
});

test('removing a member changes the key, keeps the items and locks them out', async () => {
  const me = await createIdentity('Rakib');
  const rina = await createIdentity('Rina');
  const created = await newFamily('Home', me);
  const { keyRaw } = created;
  let { file } = created;
  file = await addMember(file, keyRaw, rina);
  file = { ...file, data: await encryptFamilyData(keyRaw, { entries: [{ id: 'a', title: 'Wi-Fi', updatedAt: 1 }] }) };
  const r = await removeMember(file, keyRaw, await memberId(rina.publicKey));
  assert.notEqual(r.file.keyId, file.keyId);
  await assert.rejects(openFamily(r.file, rina), /FAMILY_NOT_MEMBER/);
  const mine = await openFamily(r.file, me);
  assert.equal((await decryptFamilyData(r.file, mine.keyRaw)).entries[0].title, 'Wi-Fi');
  await assert.rejects(decryptFamilyData(r.file, keyRaw), /FAMILY_KEY_CHANGED/);
});

test('family items merge both ways, deletions and moving out included', () => {
  const NOW = Date.UTC(2026, 10, 29);
  const fam = 'fam1';
  const e = (id, t, collectionId = fam) => ({ id, title: id, updatedAt: NOW - t * DAY, collectionId });
  const local = {
    entries: [e('mine-new', 1), e('both', 5), e('personal', 1, ''), e('moved-out', 0.5, ''), e('gone-remote', 9)],
    deleted: [tombstone('deleted-here', NOW - DAY)],
  };
  const remote = {
    entries: [e('theirs', 2), e('both', 3), e('moved-out', 4), e('deleted-here', 6)],
    deleted: [tombstone('gone-remote', NOW - 2 * DAY)],
  };
  const r = mergeFamily(local, remote, fam, NOW);
  const fileIds = r.fileData.entries.map((x) => x.id).sort();
  assert.deepEqual(fileIds, ['both', 'mine-new', 'theirs']);
  assert.ok(r.fileData.deleted.some((t) => t.id === 'moved-out'));
  assert.ok(r.fileData.deleted.some((t) => t.id === 'deleted-here'));
  assert.ok(!fileIds.includes('personal'));
  assert.deepEqual(r.upserts.map((x) => x.id).sort(), ['both', 'theirs']);
  assert.deepEqual(r.removeIds, ['gone-remote']);
  assert.equal(r.fileChanged, true);

  // Next round against the file just written: the moved-out item stays personal.
  const up = new Map(r.upserts.map((u) => [u.id, u]));
  const kept = local.entries.filter((x) => !r.removeIds.includes(x.id)).map((x) => up.get(x.id) || x);
  const local2 = { entries: [...kept, ...r.upserts.filter((u) => !local.entries.some((l) => l.id === u.id))], deleted: local.deleted };
  const r2 = mergeFamily(local2, r.fileData, fam, NOW + 1000);
  assert.deepEqual(r2.removeIds, []);
  assert.equal(r2.localChanged, false);
  assert.equal(r2.fileChanged, false);
});

test('meta merge keeps one identity and the newest family record', () => {
  const a = { identity: { publicKey: 'A', createdAt: 5 }, families: [{ id: 'f', name: 'old', updatedAt: 1 }] };
  const b = { identity: { publicKey: 'B', createdAt: 2 }, families: [{ id: 'f', name: 'new', updatedAt: 2 }, { id: 'g', name: 'g', updatedAt: 1 }] };
  const m = mergeMeta(a, b);
  assert.equal(m.identity.publicKey, 'B');
  assert.deepEqual(m.families.map((f) => f.name), ['new', 'g']);
  assert.deepEqual(mergeMeta(), {});
});

test('cleanEntry keeps the family id on edit and lets it be cleared', () => {
  const fam = '0123456789abcdef';
  const a = cleanEntry({ title: 'x', url: 'https://x.com', password: 'p', collectionId: fam });
  assert.equal(a.collectionId, fam);
  const b = cleanEntry({ title: 'x', url: 'https://x.com', password: 'p2' }, a);
  assert.equal(b.collectionId, fam);
  const c = cleanEntry({ title: 'x', url: 'https://x.com', password: 'p2', collectionId: '' }, a);
  assert.equal(c.collectionId, undefined);
  assert.equal(cleanEntry({ title: 'x', url: 'https://x.com', password: 'p', collectionId: '../evil' }).collectionId, undefined);
});

test('a vault password still opens after adding emergency access', async () => {
  const { record, dataKeyRaw } = await createVault(PW, FAST);
  const { emergency } = await createEmergency(dataKeyRaw);
  await unlockWithPassword({ ...record, emergency }, PW);
});
