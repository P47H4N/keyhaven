import { test } from 'node:test';
import assert from 'node:assert/strict';
import { base32Decode, parseTotp, totpCode, hotp } from '../lib/totp.js';
import { isFillAllowed, entryMatchesPage, baseDomain } from '../lib/domain.js';
import { findLookalike } from '../lib/phish.js';
import { parsePasswordCsv } from '../lib/csv.js';
import { cleanEntry, cardBrand, createVault, readData, writeEntries } from '../lib/vault.js';
import { importDataKey } from '../lib/crypto.js';
import { mergeData, differs } from '../lib/sync.js';

// ---------- TOTP ----------

test('TOTP matches the RFC 6238 test vectors (SHA-1, 8 digits)', async () => {
  const secret = base32Decode('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'); // "12345678901234567890"
  assert.equal(new TextDecoder().decode(secret), '12345678901234567890');
  assert.equal(await hotp(secret, Math.floor(59 / 30), { digits: 8 }), '94287082');
  assert.equal(await hotp(secret, Math.floor(1111111109 / 30), { digits: 8 }), '07081804');
  assert.equal(await hotp(secret, Math.floor(20000000000 / 30), { digits: 8 }), '65353130');
});

test('TOTP reads Base32 secrets and otpauth:// links', async () => {
  assert.ok(parseTotp('jbsw y3dp ehpk 3pxp'));
  assert.equal(parseTotp('not a secret!'), null);
  const p = parseTotp('otpauth://totp/GitHub:me%40x.com?secret=JBSWY3DPEHPK3PXP&issuer=GitHub&digits=6&period=30');
  assert.equal(p.issuer, 'GitHub');
  assert.equal(p.account, 'me@x.com');
  const r = await totpCode('JBSWY3DPEHPK3PXP', 59000);
  assert.match(r.code, /^\d{6}$/);
  assert.equal(r.remaining, 1);
  assert.equal(parseTotp('otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP'), null); // counter-based codes are not supported
});

// ---------- site matching ----------

test('subdomain matching is opt-in and never matches shared suffixes', () => {
  assert.equal(isFillAllowed('google.com', 'https://mail.google.com/'), false);
  assert.equal(isFillAllowed('google.com', 'https://mail.google.com/', { subdomains: true }), true);
  assert.equal(isFillAllowed('google.com', 'https://evilgoogle.com/', { subdomains: true }), false);
  assert.equal(isFillAllowed('google.com', 'https://google.com.evil.net/', { subdomains: true }), false);
  assert.equal(isFillAllowed('github.io', 'https://someone.github.io/', { subdomains: true }), false);
  assert.equal(isFillAllowed('co.uk', 'https://bank.co.uk/', { subdomains: true }), false);
  assert.equal(isFillAllowed('google.com', 'http://mail.google.com/', { subdomains: true }), false);
});

test('extra addresses on one entry', () => {
  const e = { type: 'login', url: 'https://accounts.google.com', urls: ['https://youtube.com'] };
  assert.equal(entryMatchesPage(e, 'https://youtube.com/login'), true);
  assert.equal(entryMatchesPage(e, 'https://accounts.google.com/'), true);
  assert.equal(entryMatchesPage(e, 'https://gmail.com/'), false);
  assert.equal(entryMatchesPage({ type: 'card', url: 'https://youtube.com' }, 'https://youtube.com/'), false);
});

test('baseDomain handles two-part suffixes', () => {
  assert.equal(baseDomain('mail.google.com'), 'google.com');
  assert.equal(baseDomain('www.bbc.co.uk'), 'bbc.co.uk');
  assert.equal(baseDomain('login.bkash.com.bd'), 'bkash.com.bd');
});

// ---------- lookalike warning ----------

test('lookalike sites are flagged, real ones are not', () => {
  const saved = ['www.paypal.com', 'accounts.google.com', 'www.bkash.com', 'x.com'];
  for (const host of ['paypa1.com', 'paypall.com', 'paypal.com.evil.net', 'paypal-secure.com', 'secure.paypal.login-check.net', 'bkassh.com', 'g00gle.com']) {
    assert.ok(findLookalike(host, saved), `${host} should warn`);
  }
  for (const host of ['paypal.com', 'www.paypal.com', 'mail.google.com', 'paypal.de', 'example.com', 'xx.com', 'github.com']) {
    assert.equal(findLookalike(host, saved), null, `${host} should not warn`);
  }
  assert.equal(findLookalike('rnicrosoft.com', ['login.microsoft.com']).reason, 'homoglyph');
});

// ---------- imports ----------

test('Bitwarden CSV: logins with 2FA, several addresses, notes and fields', () => {
  const csv = 'folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp\n'
    + 'Work,1,login,GitHub,,"pin: 1234",0,"https://github.com,https://gist.github.com",me,pw1,JBSWY3DPEHPK3PXP\n'
    + ',,note,Wi-Fi,"pass: abc",,0,,,,\n';
  const { entries, source } = parsePasswordCsv(csv);
  assert.equal(source, 'bitwarden');
  assert.equal(entries.length, 2);
  assert.deepEqual(entries[0].urls, ['https://gist.github.com']);
  assert.equal(entries[0].totp, 'JBSWY3DPEHPK3PXP');
  assert.equal(entries[0].favorite, true);
  assert.deepEqual(entries[0].tags, ['Work']);
  assert.deepEqual(entries[0].fields, [{ name: 'pin', value: '1234' }]);
  assert.equal(entries[1].type, 'note');
});

test('LastPass, 1Password and Firefox CSV', () => {
  const lp = parsePasswordCsv('url,username,password,totp,extra,name,grouping,fav\nhttps://a.com,u,p,,,A,Bank,0\nhttp://sn,,,,secret text,My note,,0\n');
  assert.equal(lp.source, 'lastpass');
  assert.equal(lp.entries[0].tags[0], 'Bank');
  assert.equal(lp.entries[1].type, 'note');
  const op = parsePasswordCsv('Title,Url,Username,Password,OTPAuth,Favorite,Archived,Tags,Notes\nMail,https://m.com,me,pw,,false,false,,\n');
  assert.equal(op.source, '1password');
  assert.equal(op.entries[0].title, 'Mail');
  const ff = parsePasswordCsv('"url","username","password","httpRealm","formActionOrigin","guid","timeCreated","timeLastUsed","timePasswordChanged"\n"https://f.com","me","pw",,"https://f.com","{x}","1","1","1"\n');
  assert.equal(ff.source, 'firefox');
  assert.equal(ff.entries[0].url, 'https://f.com');
});

// ---------- entry types and history ----------

test('cards, identities and notes are valid entries', () => {
  const card = cleanEntry({ type: 'card', number: '4111 1111 1111 1111', expMonth: '04', expYear: '2030', cvv: '123' });
  assert.equal(card.title, 'Visa •••• 1111');
  assert.equal(cardBrand('5500000000000004'), 'Mastercard');
  assert.throws(() => cleanEntry({ type: 'card', number: '' }), { message: 'ENTRY_NEEDS_CARD' });
  assert.equal(cleanEntry({ type: 'identity', fullName: 'Rahim Uddin', city: 'Dhaka' }).title, 'Rahim Uddin');
  assert.throws(() => cleanEntry({ type: 'note', note: 'x' }), { message: 'ENTRY_NEEDS_TITLE' });
  const tagged = cleanEntry({ type: 'note', title: 'n', tags: 'a, b, a', fields: [{ name: 'k', value: 'v', hidden: true }] });
  assert.deepEqual(tagged.tags, ['a', 'b']);
  assert.equal(tagged.fields[0].hidden, true);
});

test('changing a password keeps the old one in history', () => {
  const a = cleanEntry({ url: 'a.com', password: 'one' });
  const b = cleanEntry({ ...a, password: 'two' }, a);
  const c = cleanEntry({ ...b, password: 'three' }, b);
  assert.deepEqual(c.passwordHistory.map((x) => x.password), ['two', 'one']);
  const same = cleanEntry({ ...c, note: 'edited' }, c);
  assert.equal(same.passwordHistory.length, 2);
  assert.equal(c.id, a.id);
});

// ---------- sync ----------

test('sync merge: newest edit wins, deletions stick, nothing is lost', () => {
  const A = { entries: [{ id: '1', updatedAt: 10, title: 'old' }, { id: '2', updatedAt: 5 }], deleted: [] };
  const B = { entries: [{ id: '1', updatedAt: 20, title: 'new' }, { id: '3', updatedAt: 7 }], deleted: [{ id: '2', deletedAt: 6 }] };
  const m = mergeData(A, B, 100);
  assert.deepEqual(m.entries.map((e) => e.id).sort(), ['1', '3']);
  assert.equal(m.entries.find((e) => e.id === '1').title, 'new');
  assert.ok(differs(A, m));
  assert.ok(!differs(m, mergeData(m, m, 100)));
  // An edit made after the deletion brings the entry back.
  const back = mergeData({ entries: [{ id: '2', updatedAt: 9 }], deleted: [] }, B, 100);
  assert.ok(back.entries.some((e) => e.id === '2'));
});

test('vault data keeps deletion records', async () => {
  const { record, dataKeyRaw } = await createVault('correct-horse-battery-7', { iterations: 1000, recoveryIterations: 1000 });
  const key = await importDataKey(dataKeyRaw);
  const rec = await writeEntries(record, key, [], [{ id: 'x', deletedAt: 1 }]);
  assert.deepEqual((await readData(rec, key)).deleted, [{ id: 'x', deletedAt: 1 }]);
});
