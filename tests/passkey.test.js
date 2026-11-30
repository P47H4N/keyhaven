import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createPasskey, signAssertion, rpIdAllowed, cborEncode, rawToDer, b64url, fromB64url,
  cleanPasskey, mergePasskeys, passkeyView, AAGUID, ES256,
} from '../lib/passkey.js';
import { cleanEntry } from '../lib/vault.js';

// ---------- a tiny independent WebAuthn verifier (what a website's server does) ----------

function cborDecode(bytes) {
  let i = 0;
  const len = (info) => {
    if (info < 24) return info;
    if (info === 24) return bytes[i++];
    if (info === 25) { const v = (bytes[i] << 8) | bytes[i + 1]; i += 2; return v; }
    if (info === 26) { const v = ((bytes[i] << 24) >>> 0) + (bytes[i + 1] << 16) + (bytes[i + 2] << 8) + bytes[i + 3]; i += 4; return v; }
    throw new Error('len');
  };
  const item = () => {
    const b = bytes[i++];
    const major = b >> 5;
    const n = len(b & 31);
    if (major === 0) return n;
    if (major === 1) return -1 - n;
    if (major === 2) { const v = bytes.slice(i, i + n); i += n; return v; }
    if (major === 3) { const v = new TextDecoder().decode(bytes.slice(i, i + n)); i += n; return v; }
    if (major === 5) { const m = new Map(); for (let k = 0; k < n; k++) m.set(item(), item()); return m; }
    throw new Error(`major ${major}`);
  };
  const v = item();
  return { value: v, end: i };
}

function derToRaw(der) {
  assert.equal(der[0], 0x30);
  let i = 2;
  const out = [];
  for (let k = 0; k < 2; k++) {
    assert.equal(der[i++], 0x02);
    const n = der[i++];
    let v = der.slice(i, i + n);
    i += n;
    while (v.length > 32 && v[0] === 0) v = v.slice(1);
    const p = new Uint8Array(32);
    p.set(v, 32 - v.length);
    out.push(p);
  }
  return new Uint8Array([...out[0], ...out[1]]);
}

const sha256 = async (b) => new Uint8Array(await crypto.subtle.digest('SHA-256', b));
const ORIGIN = 'https://login.example.com';
const RP = 'example.com';

function parseAuthData(a) {
  return {
    rpIdHash: a.slice(0, 32), flags: a[32], counter: (a[33] << 24) | (a[34] << 16) | (a[35] << 8) | a[36],
    aaguid: a.slice(37, 53), credIdLen: (a[53] << 8) | a[54],
  };
}

async function register() {
  const challenge = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const userHandle = b64url(new Uint8Array([1, 2, 3, 4]));
  const r = await createPasskey({ rpId: RP, rpName: 'Example', userHandle, userName: 'alice@example.com', userDisplayName: 'Alice', challenge, origin: ORIGIN, credProps: true });
  return { ...r, challenge, userHandle };
}

test('registration response is what a WebAuthn server expects', async () => {
  const { passkey, response, challenge } = await register();
  const cd = JSON.parse(new TextDecoder().decode(fromB64url(response.response.clientDataJSON)));
  assert.deepEqual(cd, { type: 'webauthn.create', challenge, origin: ORIGIN, crossOrigin: false });

  const att = cborDecode(fromB64url(response.response.attestationObject)).value;
  assert.equal(att.get('fmt'), 'none');
  assert.equal(att.get('attStmt').size, 0);
  const authData = att.get('authData');
  const ad = parseAuthData(authData);
  assert.deepEqual(ad.rpIdHash, await sha256(new TextEncoder().encode(RP)));
  assert.equal(ad.flags & 0x01, 0x01, 'user present');
  assert.equal(ad.flags & 0x04, 0x04, 'user verified');
  assert.equal(ad.flags & 0x40, 0x40, 'attested credential data');
  assert.equal(ad.counter, 0);
  assert.deepEqual(ad.aaguid, AAGUID);
  const credId = authData.slice(55, 55 + ad.credIdLen);
  assert.equal(b64url(credId), response.id);
  assert.equal(response.id, passkey.credentialId);

  const { value: cose, end } = cborDecode(authData.slice(55 + ad.credIdLen));
  assert.equal(55 + ad.credIdLen + end, authData.length, 'nothing after the COSE key');
  assert.equal(cose.get(1), 2);
  assert.equal(cose.get(3), ES256);
  assert.equal(cose.get(-1), 1);
  assert.equal(cose.get(-2).length, 32);
  assert.equal(cose.get(-3).length, 32);

  // getPublicKey() (SPKI) holds the same point as the COSE key.
  const spki = fromB64url(response.response.publicKey);
  const key = await crypto.subtle.importKey('spki', spki, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify']);
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', key));
  assert.deepEqual(raw.slice(1, 33), cose.get(-2));
  assert.deepEqual(raw.slice(33), cose.get(-3));
  assert.deepEqual(response.clientExtensionResults, { credProps: { rk: true } });
  assert.equal(passkey.rpId, RP);
  assert.equal(passkey.userName, 'alice@example.com');
});

test('sign-in assertion verifies against the registered public key', async () => {
  const { passkey, response: reg, userHandle } = await register();
  const challenge = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const a = await signAssertion(passkey, { challenge, origin: ORIGIN });
  assert.equal(a.id, reg.id);
  assert.equal(a.response.userHandle, userHandle);
  const cdj = fromB64url(a.response.clientDataJSON);
  assert.deepEqual(JSON.parse(new TextDecoder().decode(cdj)), { type: 'webauthn.get', challenge, origin: ORIGIN, crossOrigin: false });
  const authData = fromB64url(a.response.authenticatorData);
  assert.equal(authData.length, 37);
  assert.equal(authData[32] & 0x40, 0, 'no attested data on sign-in');
  assert.deepEqual(authData.slice(0, 32), await sha256(new TextEncoder().encode(RP)));

  const key = await crypto.subtle.importKey('spki', fromB64url(reg.response.publicKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  const signed = new Uint8Array([...authData, ...(await sha256(cdj))]);
  const sig = derToRaw(fromB64url(a.response.signature));
  assert.ok(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, sig, signed));
  // A different challenge does not verify with that signature.
  const other = new Uint8Array([...authData, ...(await sha256(new TextEncoder().encode('x')))]);
  assert.equal(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, sig, other), false);
});

test('rpId must be the page host or a parent domain, never a public suffix', () => {
  assert.ok(rpIdAllowed('example.com', 'example.com'));
  assert.ok(rpIdAllowed('example.com', 'login.example.com'));
  assert.ok(rpIdAllowed('login.example.com', 'login.example.com'));
  assert.ok(rpIdAllowed('bbc.co.uk', 'www.bbc.co.uk'));
  assert.equal(rpIdAllowed('login.example.com', 'example.com'), false);
  assert.equal(rpIdAllowed('example.com', 'example.com.evil.net'), false);
  assert.equal(rpIdAllowed('example.com', 'notexample.com'), false);
  assert.equal(rpIdAllowed('com', 'example.com'), false);
  assert.equal(rpIdAllowed('co.uk', 'bbc.co.uk'), false);
  assert.equal(rpIdAllowed('github.io', 'alice.github.io'), false);
  assert.equal(rpIdAllowed('192.168.1.1', '192.168.1.1'), false);
  assert.equal(rpIdAllowed('', 'example.com'), false);
});

test('DER signatures: leading zero bytes and high bits', () => {
  const sig = new Uint8Array(64);
  sig[0] = 0x80; sig[31] = 1; // r has the high bit set → needs a 0x00 pad
  sig[32] = 0; sig[33] = 0; sig[34] = 0x05; // s starts with zeros → trimmed
  const der = rawToDer(sig);
  assert.deepEqual(derToRaw(der), sig);
  assert.equal(der[3], 33);
});

test('CBOR encoding matches known bytes', () => {
  assert.deepEqual([...cborEncode(10)], [0x0a]);
  assert.deepEqual([...cborEncode(-7)], [0x26]);
  assert.deepEqual([...cborEncode(500)], [0x19, 0x01, 0xf4]);
  assert.deepEqual([...cborEncode('fmt')], [0x63, 0x66, 0x6d, 0x74]);
  assert.deepEqual([...cborEncode(new Map([[1, 2]]))], [0xa1, 0x01, 0x02]);
});

test('logins keep passkeys; the UI sends ids only and cannot inject half a passkey', async () => {
  const { passkey } = await register();
  const login = cleanEntry({ title: 'example.com', url: 'https://example.com', username: 'alice', password: '', passkeys: [passkey] });
  assert.equal(login.passkeys.length, 1, 'a login may hold only a passkey');
  assert.throws(() => cleanEntry({ title: 'x', url: 'https://x.com', password: '' }), /ENTRY_NEEDS_PASSWORD/);

  // Editor save: ids only → the stored private key is kept.
  const edited = cleanEntry({ ...login, passkeys: [{ credentialId: passkey.credentialId }], title: 'Example' }, login);
  assert.equal(edited.passkeys[0].privateKey, passkey.privateKey);
  // Removing it in the editor.
  const removed = cleanEntry({ ...login, password: 'now-has-a-password', passkeys: [] }, login);
  assert.equal(removed.passkeys, undefined);
  // Not sending the field (older code paths) keeps the stored list.
  const { passkeys: _p, ...noField } = login;
  assert.equal(cleanEntry({ ...noField, title: 'Renamed' }, login).passkeys.length, 1);
  // An id that is not stored and carries no key is dropped.
  assert.deepEqual(mergePasskeys([{ credentialId: 'abc' }], []), []);
  // Backup restore: complete passkeys come back.
  const restored = cleanEntry(login, null, { keepTimes: true });
  assert.equal(restored.passkeys[0].credentialId, passkey.credentialId);
});

test('cleanPasskey rejects broken or foreign data; the UI view has no private key', async () => {
  const { passkey } = await register();
  assert.ok(cleanPasskey(passkey));
  assert.equal(cleanPasskey({ ...passkey, alg: -257 }), null);
  assert.equal(cleanPasskey({ ...passkey, rpId: 'co.uk' }), null);
  assert.equal(cleanPasskey({ ...passkey, privateKey: 'not base64!' }), null);
  const view = passkeyView(passkey);
  assert.equal('privateKey' in view, false);
  assert.equal(view.credentialId, passkey.credentialId);
});
