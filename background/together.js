// Save offers from pages, imports, emergency access, sharing and the family vault.
// Split out of service-worker.js; see that file for how the pieces fit.
import { fromB64, toB64 } from '../lib/crypto.js';
import { entryUrls, siteKey } from '../lib/domain.js';
import { checkFamilyFile, createIdentity, decryptFamilyData, encryptFamilyData, fingerprint, inviteCode, keyIdOf, memberId, memberList, mergeFamily, openFamily } from '../lib/family.js';
import { otpKey } from '../lib/otp.js';
import { addToTrash } from '../lib/trash.js';
import { cleanEntry, tombstone } from '../lib/vault.js';
import { PENDING_TTL_MS, VaultError, logins, persistEntries, readTrash, requireSession, sessGet, touch, typeOf, writeTrash } from './core.js';

// ---------- save offers from pages (F9) ----------

export async function getPending(tabId) {
  const all = (await sessGet('pending')) || {};
  const p = all[tabId];
  if (!p || Date.now() - p.at > PENDING_TTL_MS) return null;
  return p;
}

export async function setPending(tabId, value) {
  const all = (await sessGet('pending')) || {};
  if (value) all[tabId] = value; else delete all[tabId];
  await chrome.storage.session.set({ pending: all });
}

export function findSameAccount(entries, site, username) {
  return logins(entries).find((e) => e.username === username && entryUrls(e).some((u) => siteKey(u) === site));
}

/**
 * The saved login a pending offer belongs to. A change-password form usually has no username
 * box, so it is found by its old password on this site instead (only when exactly one matches).
 */
export function accountFor(entries, p) {
  const byName = p.username ? findSameAccount(entries, p.site, p.username) : null;
  if (byName || !p.oldPassword) return byName || (p.username ? null : findSameAccount(entries, p.site, ''));
  const onSite = logins(entries).filter((e) => entryUrls(e).some((u) => siteKey(u) === p.site));
  const byOld = onSite.filter((e) => e.password === p.oldPassword);
  if (byOld.length === 1) return byOld[0];
  // Already changed here (the offer was answered on another tab): the new password matches.
  const byNew = onSite.filter((e) => e.password === p.password);
  return byNew.length === 1 ? byNew[0] : null;
}

export async function savePending(tabId) {
  const p = await getPending(tabId);
  if (!p) throw new VaultError('NO_PENDING');
  const s = await requireSession();
  const existing = accountFor(s.entries, p);
  const entries = existing
    ? s.entries.map((e) => (e.id === existing.id ? cleanEntry({ ...e, password: p.password }, e) : e))
    : [...s.entries, cleanEntry({ title: p.site, url: p.origin, username: p.username, password: p.password })];
  await persistEntries(entries);
  await setPending(tabId, null);
  await touch();
  return { saved: true, updated: !!existing };
}

export function pendingView(p, s) {
  let mode = 'unknown';
  let username = p.username;
  if (s) {
    const existing = accountFor(s.entries, p);
    mode = existing ? (existing.password === p.password ? 'same' : 'update') : 'new';
    if (existing && !username) username = existing.username;
  } else if (p.oldPassword) {
    mode = 'update';
  }
  return { username, site: p.site, locked: !s, mode };
}

// ---------- imports ----------

export const dupKey = (e) => {
  const type = typeOf(e);
  if (type === 'login') return `L\n${siteKey(e.url)}\n${e.username}\n${e.password}`;
  if (type === 'otp') return `O\n${otpKey(e)}`;
  return `${type}\n${e.title}\n${e.note}\n${e.number || ''}\n${e.fullName || ''}`;
};

export async function addMany(s, rows, mapRow) {
  const seen = new Set(s.entries.map(dupKey));
  const added = [];
  let duplicates = 0;
  let invalid = 0;
  for (const row of rows) {
    let clean;
    try { clean = cleanEntry(mapRow(row)); } catch { invalid++; continue; }
    const k = dupKey(clean);
    if (seen.has(k)) { duplicates++; continue; }
    seen.add(k);
    added.push(clean);
  }
  if (added.length) await persistEntries([...s.entries, ...added]);
  return { added: added.length, duplicates, invalid };
}

// ---------- emergency access, sharing, family vault (v0.7) ----------

export const DAY_MS = 24 * 60 * 60 * 1000;

export async function saveMeta(s, meta) {
  s.meta = meta;
  await persistEntries(s.entries);
}

/** This vault's family identity (an ECDH key pair), made the first time it is needed. */
export async function ensureIdentity(s, name) {
  const meta = { ...(s.meta || {}) };
  if (!meta.identity) {
    meta.identity = await createIdentity(name || '');
    await saveMeta(s, meta);
  } else if (name && name !== meta.identity.name) {
    meta.identity = { ...meta.identity, name: String(name).slice(0, 60) };
    await saveMeta(s, meta);
  }
  return s.meta.identity;
}

export const familyOf = (s, id) => (s.meta?.families || []).find((f) => f.id === id && !f.removed);

export async function putFamily(s, fam) {
  const families = [...(s.meta?.families || []).filter((f) => f.id !== fam.id), { ...fam, updatedAt: Date.now() }];
  await saveMeta(s, { ...(s.meta || {}), families });
}

/** Family items leave this vault (removed from the family, or left it): they go to the trash. */
export async function dropFamilyItems(s, familyId) {
  const gone = s.entries.filter((e) => e.collectionId === familyId);
  if (!gone.length) return 0;
  let trash = await readTrash(s);
  for (const e of gone) trash = addToTrash(trash, e);
  await persistEntries(s.entries.filter((e) => e.collectionId !== familyId), [...(s.deleted || []), ...gone.map((e) => tombstone(e.id))]);
  await writeTrash(s, trash);
  return gone.length;
}

export async function familyView(s, fam) {
  if (!fam) return null;
  return {
    id: fam.id, name: fam.name, role: fam.role, removed: !!fam.removed,
    count: s.entries.filter((e) => e.collectionId === fam.id).length,
  };
}

export async function meView(identity) {
  return { name: identity.name, invite: inviteCode(identity), words: await fingerprint(identity.publicKey), id: await memberId(identity.publicKey) };
}

/** Exchange items with one family file (see 'family:merge'). */
export async function familyMerge(s, id, file) {
  await lib(() => checkFamilyFile(file));
  let fam = familyOf(s, id);
  if (!fam || file.id !== id) throw new VaultError('FAMILY_OTHER');
  let keyRaw = fromB64(fam.key);
  if (file.keyId !== fam.keyId) {
    // Someone removed a member and changed the key: take the new one from the file.
    try {
      keyRaw = (await openFamily(file, s.meta.identity)).keyRaw;
    } catch {
      await putFamily(s, { ...fam, removed: true, key: '' });
      const dropped = await dropFamilyItems(s, id);
      return { removed: true, dropped };
    }
    fam = { ...fam, key: toB64(keyRaw), keyId: await keyIdOf(keyRaw) };
    await putFamily(s, fam);
  }
  const remote = await decryptFamilyData(file, keyRaw);
  const r = mergeFamily({ entries: s.entries, deleted: s.deleted || [] }, remote, id);
  if (r.localChanged) {
    const up = new Map();
    for (const e of r.upserts) {
      try { up.set(e.id, cleanEntry({ ...e, collectionId: id }, null, { keepTimes: true })); } catch { /* skip a broken item */ }
    }
    const removed = s.entries.filter((e) => r.removeIds.includes(e.id));
    const entries = s.entries.filter((e) => !r.removeIds.includes(e.id)).map((e) => up.get(e.id) || e);
    for (const [eid, e] of up) if (!s.entries.some((x) => x.id === eid)) entries.push(e);
    await persistEntries(entries, [...(s.deleted || []), ...removed.map((e) => tombstone(e.id))]);
    if (removed.length) {
      let trash = await readTrash(s);
      for (const e of removed) trash = addToTrash(trash, e);
      await writeTrash(s, trash);
    }
  }
  if (file.name !== fam.name) await putFamily(s, { ...fam, name: file.name });
  const out = r.fileChanged ? { ...file, data: await encryptFamilyData(keyRaw, r.fileData), updatedAt: Date.now() } : null;
  await touch();
  return { file: out, localChanged: r.localChanged, members: await memberList(file), family: await familyView(s, familyOf(s, id)) };
}

/** Library errors (Error('CODE')) become VaultErrors so the page gets the code. */
export async function lib(fn) {
  try { return await fn(); } catch (e) { throw e instanceof VaultError ? e : new VaultError(e.message); }
}
