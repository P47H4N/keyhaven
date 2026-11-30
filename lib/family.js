// Family vault: items shared by a few people through one encrypted file in a shared
// folder (e.g. a shared Google Drive folder). No server.
//
// Keys
//   - Every person has an identity: an ECDH P-256 key pair kept inside their own vault.
//     Their public key travels as an invite code ("SVID1:…"); both sides compare a
//     6-word fingerprint (by phone or in person) so a swapped code is noticed.
//   - A family has its own random 256-bit key. The family file stores it once per member,
//     wrapped for that member's public key (ephemeral ECDH + HKDF-SHA256 + AES-256-GCM).
//   - Removing a member makes a new family key, re-encrypts the items and wraps the new
//     key only for the people who stay. (What the removed person already saw, they keep.)
//
// Items
//   Family items are ordinary vault items with collectionId = family id, so search,
//   autofill and the popup need nothing new. mergeFamily() exchanges them with the file
//   using the same newest-edit-wins rules as folder sync (lib/sync.js).
//
// Every member who holds the family key can add, change and delete items, and add members.
// Members must trust each other. Pure logic, no chrome.* calls, unit-testable.

import { randomBytes, toB64, fromB64, importDataKey, encryptBytes, decryptBytes, encryptJson, decryptJson } from './crypto.js';
import { mergeData } from './sync.js';
import { tombstone } from './vault.js';
import { WORDS } from './wordlist.js';

export const FAMILY_FORMAT = 'securevault-family';
const CURVE = { name: 'ECDH', namedCurve: 'P-256' };
const INFO = new TextEncoder().encode('securevault-family-v1');
const INVITE_PREFIX = 'SVID1:';
const MAX_MEMBERS = 20;

const b64url = (s) => s.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = (s) => { const t = s.replace(/-/g, '+').replace(/_/g, '/'); return t + '='.repeat((4 - (t.length % 4)) % 4); };
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha256 = async (bytes) => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
const cleanName = (n) => String(n ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);

// ---------- identity ----------

export async function createIdentity(name) {
  const pair = await crypto.subtle.generateKey(CURVE, true, ['deriveBits']);
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  return { name: cleanName(name), publicKey: toB64(pub), privateJwk: await crypto.subtle.exportKey('jwk', pair.privateKey), createdAt: Date.now() };
}

/** Throws INVITE_FORMAT unless it is an uncompressed P-256 point the browser accepts. */
async function importPublic(pubB64) {
  let raw;
  try { raw = fromB64(pubB64); } catch { throw new Error('INVITE_FORMAT'); }
  if (raw.length !== 65 || raw[0] !== 4) throw new Error('INVITE_FORMAT');
  try { return await crypto.subtle.importKey('raw', raw, CURVE, true, []); } catch { throw new Error('INVITE_FORMAT'); }
}

/** Short id of a public key (16 hex characters). */
export async function memberId(pubB64) {
  return hex((await sha256(fromB64(pubB64))).slice(0, 8));
}

/** Six words both people read aloud to be sure the invite code was not swapped. */
export async function fingerprint(pubB64) {
  return [...(await sha256(fromB64(pubB64))).slice(0, 6)].map((b) => WORDS[b]);
}

export function inviteCode(identity) {
  return INVITE_PREFIX + b64url(btoa(unescape(encodeURIComponent(JSON.stringify({ n: identity.name, k: identity.publicKey })))));
}

export async function parseInvite(text) {
  const m = /SVID1:([A-Za-z0-9_-]+)/.exec(String(text ?? ''));
  if (!m) throw new Error('INVITE_FORMAT');
  let o;
  try { o = JSON.parse(decodeURIComponent(escape(atob(unb64url(m[1]))))); } catch { throw new Error('INVITE_FORMAT'); }
  if (typeof o?.k !== 'string') throw new Error('INVITE_FORMAT');
  await importPublic(o.k);
  return { name: cleanName(o.n) || '?', publicKey: o.k };
}

// ---------- wrapping the family key for one member ----------

async function hkdfKey(shared, salt) {
  const base = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: INFO }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function wrapFor(pubB64, keyRaw) {
  const recipient = await importPublic(pubB64);
  const eph = await crypto.subtle.generateKey(CURVE, true, ['deriveBits']);
  const epk = new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: recipient }, eph.privateKey, 256));
  const kek = await hkdfKey(shared, new Uint8Array([...epk, ...fromB64(pubB64)]));
  shared.fill(0);
  return { epk: toB64(epk), box: await encryptBytes(kek, keyRaw) };
}

export async function unwrapWith(identity, wrapped) {
  const priv = await crypto.subtle.importKey('jwk', identity.privateJwk, CURVE, false, ['deriveBits']);
  const epk = await importPublic(wrapped.epk);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: epk }, priv, 256));
  const kek = await hkdfKey(shared, new Uint8Array([...fromB64(wrapped.epk), ...fromB64(identity.publicKey)]));
  shared.fill(0);
  try { return await decryptBytes(kek, wrapped.box); } catch { throw new Error('FAMILY_NOT_MEMBER'); }
}

// ---------- the family file ----------

export const keyIdOf = async (keyRaw) => hex((await sha256(keyRaw)).slice(0, 8));

export function checkFamilyFile(file) {
  if (file?.format !== FAMILY_FORMAT || file.version !== 1 || typeof file.id !== 'string' || !Array.isArray(file.members) || !file.data?.ct) {
    throw new Error('FAMILY_FORMAT');
  }
  return file;
}

async function member(info, keyRaw, role) {
  return {
    id: await memberId(info.publicKey), name: cleanName(info.name) || '?', publicKey: info.publicKey, role,
    addedAt: Date.now(), wrapped: await wrapFor(info.publicKey, keyRaw),
  };
}

export async function encryptFamilyData(keyRaw, data) {
  return encryptJson(await importDataKey(keyRaw), { entries: data.entries || [], deleted: data.deleted || [] });
}

export async function decryptFamilyData(file, keyRaw) {
  if ((await keyIdOf(keyRaw)) !== file.keyId) throw new Error('FAMILY_KEY_CHANGED');
  const d = await decryptJson(await importDataKey(keyRaw), file.data);
  return { entries: d.entries || [], deleted: d.deleted || [] };
}

/** A new family with one member (its creator, the owner). */
export async function newFamily(name, me) {
  const keyRaw = randomBytes(32);
  const id = hex(randomBytes(8));
  const file = {
    format: FAMILY_FORMAT, version: 1, id, name: cleanName(name) || 'Family', keyId: await keyIdOf(keyRaw),
    members: [await member(me, keyRaw, 'owner')], data: await encryptFamilyData(keyRaw, {}), updatedAt: Date.now(),
  };
  return { file, keyRaw };
}

export async function addMember(file, keyRaw, info) {
  checkFamilyFile(file);
  const id = await memberId(info.publicKey);
  if (file.members.some((m) => m.id === id)) throw new Error('FAMILY_ALREADY_MEMBER');
  if (file.members.length >= MAX_MEMBERS) throw new Error('FAMILY_FULL');
  return { ...file, members: [...file.members, await member(info, keyRaw, 'member')], updatedAt: Date.now() };
}

/** Remove a member and change the family key. Returns the new file and key. */
export async function removeMember(file, oldKeyRaw, removeId) {
  checkFamilyFile(file);
  if (!file.members.some((m) => m.id === removeId)) throw new Error('FAMILY_NOT_MEMBER');
  const stay = file.members.filter((m) => m.id !== removeId);
  if (!stay.length) throw new Error('FAMILY_LAST_MEMBER');
  const data = await decryptFamilyData(file, oldKeyRaw);
  const keyRaw = randomBytes(32);
  const members = [];
  for (const m of stay) members.push({ ...m, wrapped: await wrapFor(m.publicKey, keyRaw) });
  return {
    file: { ...file, keyId: await keyIdOf(keyRaw), members, data: await encryptFamilyData(keyRaw, data), updatedAt: Date.now() },
    keyRaw,
  };
}

/** The family key from the file, for this identity. Throws FAMILY_NOT_MEMBER. */
export async function openFamily(file, identity) {
  checkFamilyFile(file);
  const me = file.members.find((m) => m.publicKey === identity?.publicKey);
  if (!me) throw new Error('FAMILY_NOT_MEMBER');
  const keyRaw = await unwrapWith(identity, me.wrapped);
  if ((await keyIdOf(keyRaw)) !== file.keyId) throw new Error('FAMILY_FORMAT');
  return { keyRaw, me };
}

/** Members as the UI shows them (no wrapped keys). */
export async function memberList(file) {
  return Promise.all(file.members.map(async (m) => ({ id: m.id, name: m.name, role: m.role, addedAt: m.addedAt, words: await fingerprint(m.publicKey) })));
}

// ---------- exchanging items ----------

/**
 * Merge this vault's items of one family with the family file's.
 * @param {{ entries, deleted }} local  the whole personal vault (entries + tombstones)
 * @param {{ entries, deleted }} remote decrypted family file data
 * @returns {{ fileData, upserts, removeIds, fileChanged, localChanged }}
 *   fileData  — write back to the family file
 *   upserts   — items to add or replace in this vault
 *   removeIds — this vault's family items that were deleted by someone else
 */
export function mergeFamily(local, remote, familyId, now = Date.now()) {
  const remoteEntries = (remote.entries || []).map((e) => ({ ...e, collectionId: familyId }));
  const remoteLive = new Set(remoteEntries.map((e) => e.id));
  const remoteKnown = new Set([...remoteLive, ...(remote.deleted || []).map((t) => t.id)]);
  // Mine: items in this family, plus ones I moved out of it that the file still holds.
  const mine = (local.entries || []).filter((e) => e.collectionId === familyId || remoteLive.has(e.id));
  const myTombs = (local.deleted || []).filter((t) => remoteKnown.has(t.id) || mine.some((e) => e.id === t.id));
  const merged = mergeData({ entries: mine, deleted: myTombs }, { entries: remoteEntries, deleted: remote.deleted || [] }, now);

  const stay = merged.entries.filter((e) => e.collectionId === familyId);
  const movedOut = merged.entries.filter((e) => e.collectionId !== familyId);
  const fileData = { entries: stay, deleted: [...merged.deleted, ...movedOut.map((e) => tombstone(e.id, Math.max(now, (Number(e.updatedAt) || 0) + 1)))] };

  const localById = new Map((local.entries || []).map((e) => [e.id, e]));
  const upserts = stay.filter((e) => {
    const l = localById.get(e.id);
    return !l || (Number(e.updatedAt) || 0) > (Number(l.updatedAt) || 0);
  });
  const stayIds = new Set(stay.map((e) => e.id));
  const removeIds = (local.entries || []).filter((e) => e.collectionId === familyId && !stayIds.has(e.id)).map((e) => e.id);

  const sig = (d) => JSON.stringify([
    (d.entries || []).map((e) => `${e.id}:${e.updatedAt}`).sort(),
    (d.deleted || []).map((t) => t.id).sort(),
  ]);
  return { fileData, upserts, removeIds, fileChanged: sig(fileData) !== sig(remote), localChanged: upserts.length > 0 || removeIds.length > 0 };
}

// ---------- the identity and family keys inside the personal vault ----------

/**
 * Merge the vault's `meta` (identity + families) from two copies of the same vault.
 * The older identity wins (so every computer ends up with the same key pair); each family's
 * newer record wins.
 */
export function mergeMeta(a = {}, b = {}) {
  const ids = [a.identity, b.identity].filter((x) => x?.publicKey);
  const identity = ids.sort((x, y) => (x.createdAt || 0) - (y.createdAt || 0))[0];
  const fams = new Map();
  for (const f of [...(a.families || []), ...(b.families || [])]) {
    if (!f?.id) continue;
    const prev = fams.get(f.id);
    if (!prev || (f.updatedAt || 0) > (prev.updatedAt || 0)) fams.set(f.id, f);
  }
  const out = {};
  if (identity) out.identity = identity;
  if (fams.size) out.families = [...fams.values()];
  return out;
}
