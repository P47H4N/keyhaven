// Passkeys (WebAuthn credentials) kept in the vault: SecureVault acts as the authenticator.
// Pure logic on the Web Crypto API: no chrome.* calls, so it is unit-testable in Node.
//
// A passkey is an ES256 (ECDSA P-256 / SHA-256) key pair. The private key (PKCS#8) lives
// in the encrypted vault on a login item; the website only ever gets the public key and
// signatures. Formats follow the W3C WebAuthn Level 3 spec (authenticator data, "none"
// attestation, COSE key, DER signature).

import { toB64, fromB64, randomBytes } from './crypto.js';
import { isSharedSuffix } from './domain.js';

export const ES256 = -7;
// Identifies "SecureVault" as the authenticator model (random, fixed).
export const AAGUID = new Uint8Array([0x5e, 0xc7, 0x0a, 0x17, 0x9b, 0x2d, 0x4c, 0x61, 0xa8, 0x3f, 0x16, 0xe2, 0x7d, 0x04, 0xb9, 0x53]);

// Authenticator data flags.
const UP = 0x01; // user present: the user clicked in SecureVault's own window
const UV = 0x04; // user verified: the vault is unlocked with the master password / PIN
const BE = 0x08; // backup eligible: the key can be synced and backed up
const BS = 0x10; // backed up: it is part of the vault (folder sync / backup file)
const AT = 0x40; // attested credential data included (registration only)

const enc = new TextEncoder();

export const b64url = (bytes) => toB64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export function fromB64url(s) {
  const t = String(s).replace(/-/g, '+').replace(/_/g, '/');
  return fromB64(t + '==='.slice((t.length + 3) % 4));
}
const isB64url = (s, max) => typeof s === 'string' && s.length > 0 && s.length <= max && /^[A-Za-z0-9_-]+$/.test(s);

const sha256 = async (bytes) => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of parts) { out.set(p, i); i += p.length; }
  return out;
};

// ---------- CBOR (only what WebAuthn needs: ints, byte/text strings, maps) ----------

function cborHead(major, n) {
  if (n < 24) return [(major << 5) | n];
  if (n < 0x100) return [(major << 5) | 24, n];
  if (n < 0x10000) return [(major << 5) | 25, n >> 8, n & 0xff];
  return [(major << 5) | 26, (n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
}

/** Encode ints, Uint8Array, strings and Maps (keys kept in the given order). */
export function cborEncode(v) {
  if (typeof v === 'number') {
    if (!Number.isInteger(v)) throw new Error('CBOR_INT_ONLY');
    return new Uint8Array(v >= 0 ? cborHead(0, v) : cborHead(1, -1 - v));
  }
  if (v instanceof Uint8Array) return concat(new Uint8Array(cborHead(2, v.length)), v);
  if (typeof v === 'string') { const b = enc.encode(v); return concat(new Uint8Array(cborHead(3, b.length)), b); }
  if (v instanceof Map) {
    const parts = [new Uint8Array(cborHead(5, v.size))];
    for (const [k, x] of v) parts.push(cborEncode(k), cborEncode(x));
    return concat(...parts);
  }
  throw new Error('CBOR_TYPE');
}

// ---------- rpId rules ----------

/**
 * May a page on `host` use `rpId`? It must be the host itself or a parent domain of it,
 * and never a bare public suffix ("com", "co.uk", "github.io").
 */
export function rpIdAllowed(rpId, host) {
  const r = String(rpId || '').toLowerCase();
  const h = String(host || '').toLowerCase();
  if (!r || !h || r.length > 253 || !/^[a-z0-9.-]+$/.test(r)) return false;
  if (/^[\d.]+$/.test(r) || !r.includes('.')) return false; // IP address or single label
  if (r.startsWith('.') || r.endsWith('.') || r.includes('..') || isSharedSuffix(r)) return false;
  return h === r || h.endsWith(`.${r}`);
}

// ---------- the pieces of a WebAuthn response ----------

/** clientDataJSON exactly as browsers build it. */
export function clientDataJSON(type, challenge, origin) {
  return enc.encode(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
}

/** COSE_Key for an EC2 P-256 public key from its 65-byte uncompressed point. */
export function coseKey(rawPublic) {
  return cborEncode(new Map([[1, 2], [3, ES256], [-1, 1], [-2, rawPublic.slice(1, 33)], [-3, rawPublic.slice(33, 65)]]));
}

export async function authenticatorData(rpId, { counter = 0, attested = null } = {}) {
  const rpHash = await sha256(enc.encode(rpId));
  const flags = UP | UV | BE | BS | (attested ? AT : 0);
  const head = concat(rpHash, new Uint8Array([flags, (counter >>> 24) & 0xff, (counter >>> 16) & 0xff, (counter >>> 8) & 0xff, counter & 0xff]));
  if (!attested) return head;
  const { credentialId, cose } = attested;
  return concat(head, AAGUID, new Uint8Array([credentialId.length >> 8, credentialId.length & 0xff]), credentialId, cose);
}

/** Web Crypto signs ECDSA as r‖s; WebAuthn wants an ASN.1 DER sequence. */
export function rawToDer(sig) {
  const int = (b) => {
    let i = 0;
    while (i < b.length - 1 && b[i] === 0) i++;
    let v = b.slice(i);
    if (v[0] & 0x80) v = concat(new Uint8Array([0]), v);
    return concat(new Uint8Array([0x02, v.length]), v);
  };
  const r = int(sig.slice(0, 32));
  const s = int(sig.slice(32, 64));
  return concat(new Uint8Array([0x30, r.length + s.length]), r, s);
}

// ---------- create (registration) and get (sign-in) ----------

const clip = (v, max) => String(v ?? '').slice(0, max);

/**
 * Make a new passkey for `rp` / `user`, and the registration response for the site.
 * @returns {Promise<{ passkey: object, response: object }>}  passkey goes into the vault; response to the page
 */
export async function createPasskey({ rpId, rpName, userHandle, userName, userDisplayName, challenge, origin, credProps = false }, now = Date.now()) {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  const rawPublic = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const spki = new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey));
  const credentialId = randomBytes(16);
  const cose = coseKey(rawPublic);

  const cdj = clientDataJSON('webauthn.create', challenge, origin);
  const authData = await authenticatorData(rpId, { attested: { credentialId, cose } });
  const attestationObject = cborEncode(new Map(/** @type {[string, any][]} */ ([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]])));
  const id = b64url(credentialId);

  const passkey = {
    credentialId: id,
    rpId,
    rpName: clip(rpName, 200),
    userHandle,
    userName: clip(userName, 500),
    userDisplayName: clip(userDisplayName, 500),
    privateKey: b64url(pkcs8),
    publicKey: b64url(cose),
    alg: ES256,
    counter: 0,
    discoverable: true,
    createdAt: now,
  };
  const response = {
    id,
    rawId: id,
    type: 'public-key',
    authenticatorAttachment: 'platform',
    response: {
      clientDataJSON: b64url(cdj),
      attestationObject: b64url(attestationObject),
      authenticatorData: b64url(authData),
      publicKey: b64url(spki),
      publicKeyAlgorithm: ES256,
      transports: ['internal', 'hybrid'],
    },
    clientExtensionResults: credProps ? { credProps: { rk: true } } : {},
  };
  return { passkey, response };
}

/** Sign a sign-in challenge with a stored passkey. */
export async function signAssertion(passkey, { challenge, origin }) {
  const key = await crypto.subtle.importKey('pkcs8', fromB64url(passkey.privateKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const cdj = clientDataJSON('webauthn.get', challenge, origin);
  // Synced passkeys report a counter of 0 (copies on two computers could not keep one count).
  const authData = await authenticatorData(passkey.rpId, { counter: 0 });
  const raw = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, concat(authData, await sha256(cdj))));
  return {
    id: passkey.credentialId,
    rawId: passkey.credentialId,
    type: 'public-key',
    authenticatorAttachment: 'platform',
    response: {
      clientDataJSON: b64url(cdj),
      authenticatorData: b64url(authData),
      signature: b64url(rawToDer(raw)),
      userHandle: passkey.userHandle || null,
    },
    clientExtensionResults: {},
  };
}

// ---------- validation of stored passkeys (backup restore, sync, editor) ----------

/** A stored passkey, cleaned; null when it is not usable. */
export function cleanPasskey(p) {
  if (!p || typeof p !== 'object') return null;
  if (!isB64url(p.credentialId, 1400) || !isB64url(p.privateKey, 400) || !isB64url(p.publicKey, 400)) return null;
  if (Number(p.alg) !== ES256) return null;
  const rpId = String(p.rpId || '').toLowerCase();
  if (!rpIdAllowed(rpId, rpId)) return null;
  if (p.userHandle != null && p.userHandle !== '' && !isB64url(p.userHandle, 100)) return null;
  return {
    credentialId: p.credentialId,
    rpId,
    rpName: clip(p.rpName, 200),
    userHandle: p.userHandle || '',
    userName: clip(p.userName, 500),
    userDisplayName: clip(p.userDisplayName, 500),
    privateKey: p.privateKey,
    publicKey: p.publicKey,
    alg: ES256,
    counter: 0,
    discoverable: p.discoverable !== false,
    createdAt: Number(p.createdAt) || Date.now(),
    ...(Number(p.lastUsedAt) ? { lastUsedAt: Number(p.lastUsedAt) } : {}),
  };
}

/**
 * The passkey list for a login being saved. Passkeys already stored are kept as they are
 * (the UI only sends their ids, never the private keys); new ones must be complete.
 * `input` undefined → keep the stored list.
 */
export function mergePasskeys(input, stored = []) {
  if (!Array.isArray(input)) return stored;
  const out = [];
  const seen = new Set();
  for (const p of input) {
    const id = typeof p?.credentialId === 'string' ? p.credentialId : '';
    if (!id || seen.has(id)) continue;
    const v = stored.find((x) => x.credentialId === id) || cleanPasskey(p);
    if (v) { out.push(v); seen.add(id); }
  }
  return out.slice(0, 50);
}

/** What the UI may see of a passkey (no private key). */
export function passkeyView(p) {
  const { privateKey: _secret, ...rest } = p;
  return rest;
}
