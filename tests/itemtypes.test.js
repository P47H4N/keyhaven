// v0.9: field-only item types, identity documents, 2FA backup codes and attachments.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanEntry, ENTRY_TYPES } from '../lib/vault.js';
import {
  FIELD_TYPES, cleanRecoveryCodes, keyKind, shortAddress, wifiQrText, withoutProtected, protectedKeys, defaultTitle,
} from '../lib/itemtypes.js';
import { ATTACH_MAX_BYTES, attachmentView, attachmentsSize, b64Size, cleanAttachment, mergeAttachments, sizeLabel } from '../lib/attachments.js';

test('every field type is a known entry type', () => {
  for (const k of Object.keys(FIELD_TYPES)) assert.ok(ENTRY_TYPES.includes(k), k);
});

test('an SSH key keeps its fields and needs a key', () => {
  const e = cleanEntry({ type: 'ssh', host: ' prod.example.com ', username: 'deploy', privateKey: '-----BEGIN OPENSSH PRIVATE KEY-----\r\nabc\r\n-----END OPENSSH PRIVATE KEY-----\n', publicKey: 'ssh-ed25519 AAAAC3 me@pc' });
  assert.equal(e.type, 'ssh');
  assert.equal(e.host, 'prod.example.com');
  assert.equal(e.title, 'prod.example.com');
  assert.ok(!e.privateKey.includes('\r'));
  assert.equal(FIELD_TYPES.ssh.sub(e), 'deploy@prod.example.com · ed25519');
  assert.throws(() => cleanEntry({ type: 'ssh', title: 'empty' }), /ENTRY_NEEDS_VALUE/);
});

test('API key, licence and bank items', () => {
  const api = cleanEntry({ type: 'apikey', service: 'GitHub', key: 'ghp_123', expires: '2027-01-01' });
  assert.equal(api.title, 'GitHub');
  assert.match(FIELD_TYPES.apikey.sub(api), /GitHub/);
  const lic = cleanEntry({ type: 'license', product: 'Photo Editor', key: 'AAAA-BBBB' });
  assert.equal(lic.title, 'Photo Editor');
  const bk = cleanEntry({ type: 'bank', kind: 'bkash', mobile: '01711-000000', pin: '12345' });
  assert.equal(bk.title, 'bKash');
  assert.equal(FIELD_TYPES.bank.sub(bk), 'bKash · •••• 0000');
  const bad = cleanEntry({ type: 'bank', kind: 'paypal?', accountNumber: '1234567890', bankName: 'Sonali Bank' });
  assert.equal(bad.kind, 'bank'); // unknown choice → the first one
  assert.equal(FIELD_TYPES.bank.sub(bad), 'Sonali Bank · •••• 7890');
});

test('Wi-Fi items and their join QR text', () => {
  const w = cleanEntry({ type: 'wifi', ssid: 'Home;Net', password: 'pa:ss', hidden: true });
  assert.equal(w.title, 'Home;Net');
  assert.equal(w.security, 'WPA');
  assert.equal(wifiQrText(w), 'WIFI:T:WPA;S:Home\\;Net;P:pa\\:ss;H:true;;');
  assert.equal(wifiQrText({ ssid: 'Cafe', security: 'nopass' }), 'WIFI:T:nopass;S:Cafe;;');
  assert.throws(() => cleanEntry({ type: 'wifi', title: 'x', password: 'y' }), /ENTRY_NEEDS_VALUE/);
});

test('a wallet seed phrase is protected: stripped from views, kept on an empty edit', () => {
  const w = cleanEntry({ type: 'wallet', network: 'Bitcoin', seed: '  abandon   ability\nable about ' });
  assert.equal(w.seed, 'abandon ability able about');
  assert.deepEqual(protectedKeys('wallet'), ['seed', 'seedPassphrase', 'privateKey']);
  const view = withoutProtected(w);
  assert.equal(view.seed, undefined);
  assert.deepEqual(view.protectedSet, { seed: true, seedPassphrase: false, privateKey: false });
  const edited = cleanEntry({ ...view, type: 'wallet', network: 'BTC', seed: '' }, w);
  assert.equal(edited.seed, 'abandon ability able about');
  assert.equal(edited.network, 'BTC');
  assert.equal(withoutProtected({ type: 'note', title: 'x' }).protectedSet, undefined);
});

test('identity keeps NID and passport numbers', () => {
  const e = cleanEntry({ type: 'identity', fullName: 'Rahim', nid: '1990123456789', passport: 'A01234567', passportExpiry: '2030-05-01' });
  assert.equal(e.nid, '1990123456789');
  assert.equal(e.passport, 'A01234567');
});

test('helpers: key kinds, short addresses, default titles', () => {
  assert.equal(keyKind('ssh-rsa AAAA x'), 'rsa');
  assert.equal(keyKind('-----BEGIN RSA PRIVATE KEY-----'), 'rsa');
  assert.equal(keyKind('-----BEGIN EC PRIVATE KEY-----'), 'ecdsa');
  assert.equal(keyKind('ecdsa-sha2-nistp256 AAAA'), 'ecdsa nistp256');
  assert.equal(keyKind('garbage'), '');
  assert.equal(shortAddress('bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh'), 'bc1qxy2k…hx0wlh');
  assert.equal(shortAddress('short'), 'short');
  assert.equal(defaultTitle('wallet', {}), 'Wallet');
  assert.equal(defaultTitle('bank', { kind: 'nagad' }), 'Nagad');
  assert.equal(defaultTitle('note', {}), '');
});

test('2FA backup codes: pasted text, ticks, duplicates and limits', () => {
  assert.deepEqual(cleanRecoveryCodes('1. abcd efgh\n2. ijkl mnop\nabcd efgh\n\n'), [
    { code: 'abcd efgh', used: false }, { code: 'ijkl mnop', used: false },
  ]);
  assert.deepEqual(cleanRecoveryCodes([{ code: 'x1', used: true }, 'x2']), [{ code: 'x1', used: true }, { code: 'x2', used: false }]);
  assert.equal(cleanRecoveryCodes(Array.from({ length: 80 }, (_, i) => `c${i}`)).length, 50);

  const otp = cleanEntry({ type: 'otp', secret: 'JBSWY3DPEHPK3PXP', issuer: 'X', recoveryCodes: 'one\ntwo' });
  assert.equal(otp.recoveryCodes.length, 2);
  const kept = cleanEntry({ type: 'otp', issuer: 'X' }, otp); // an edit without the codes keeps them
  assert.equal(kept.recoveryCodes.length, 2);
  const none = cleanEntry({ type: 'otp', issuer: 'X', recoveryCodes: [] }, otp);
  assert.equal(none.recoveryCodes, undefined);
});

// ---------- attachments ----------

const b64 = (s) => Buffer.from(s).toString('base64');

test('attachments: new files are cleaned, stored ones kept by id, data never in views', () => {
  const a = cleanAttachment({ name: 'scan/../id?.png', mime: 'image/png', data: b64('hello') });
  assert.equal(a.name, 'scan_.._id_.png');
  assert.equal(a.size, 5);
  assert.equal(attachmentView(a).data, undefined);
  assert.equal(cleanAttachment({ name: 'x', mime: '<script>', data: b64('x') }).mime, 'application/octet-stream');
  assert.throws(() => cleanAttachment({ name: 'x', data: 'not base64!' }), /ATTACH_FORMAT/);
  assert.throws(() => cleanAttachment({ name: 'x', data: '' }), /ATTACH_FORMAT/);
  assert.throws(() => cleanAttachment({ name: 'big', data: 'A'.repeat(Math.ceil((ATTACH_MAX_BYTES + 3) / 3) * 4) }), /ATTACH_TOO_BIG/);

  const stored = [a];
  assert.equal(mergeAttachments(undefined, stored), stored);
  assert.deepEqual(mergeAttachments([{ id: a.id }], stored), stored);
  assert.deepEqual(mergeAttachments([], stored), []);
  const added = mergeAttachments([{ id: a.id }, { name: 'b.txt', mime: 'text/plain', data: b64('bb') }], stored);
  assert.equal(added.length, 2);
  assert.notEqual(added[1].id, a.id);
  assert.throws(() => mergeAttachments(Array.from({ length: 11 }, (_, i) => ({ name: `${i}`, data: b64('z') })), []), /ATTACH_TOO_MANY/);
  // sync / backup: whole attachments with their own ids and times
  assert.equal(mergeAttachments([a], [], { keepTimes: true })[0].id, a.id);
});

test('attachments live inside the entry and survive edits that leave them out', () => {
  const e = cleanEntry({ type: 'note', title: 'ID', attachments: [{ name: 'nid.jpg', mime: 'image/jpeg', data: b64('jpeg') }] });
  assert.equal(e.attachments.length, 1);
  const edited = cleanEntry({ type: 'note', title: 'ID card' }, e);
  assert.equal(edited.attachments.length, 1);
  assert.equal(attachmentsSize([e, edited]), 8);
  assert.equal(b64Size(b64('abcd')), 4);
  assert.equal(sizeLabel(10), '10 B');
  assert.equal(sizeLabel(5000), '5 KB');
  assert.equal(sizeLabel(3 * 1024 * 1024), '3.0 MB');
});

test('re-saving a whole entry keeps attachment ids; shares carry the new types', async () => {
  const { shareableEntry } = await import('../lib/share.js');
  const e = cleanEntry({ type: 'note', title: 'ID', attachments: [{ name: 'a.txt', data: b64('a') }] });
  const again = cleanEntry({ ...e, title: 'ID 2' }, e);
  assert.equal(again.attachments[0].id, e.attachments[0].id);
  assert.equal(again.attachments[0].addedAt, e.attachments[0].addedAt);
  assert.equal(shareableEntry(e).attachments, undefined);
  const w = cleanEntry({ type: 'wifi', ssid: 'Home', password: 'secret' });
  // Empty values are left out of a share.
  assert.deepEqual(shareableEntry(w), { type: 'wifi', title: 'Home', tags: [], fields: [], ssid: 'Home', password: 'secret', security: 'WPA', hidden: false });
});

test('the list copy button copies the main value (a mobile wallet: its number)', async () => {
  const { mainKey } = await import('../lib/itemtypes.js');
  assert.equal(mainKey({ type: 'bank', accountNumber: '1', mobile: '2' }), 'accountNumber');
  assert.equal(mainKey({ type: 'bank', mobile: '2' }), 'mobile');
  assert.equal(mainKey({ type: 'wallet', seed: 'x' }), '');
  assert.equal(mainKey({ type: 'wifi', ssid: 'x' }), '');
  assert.equal(mainKey({ type: 'note' }), '');
});
