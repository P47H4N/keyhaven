// End-to-end tests for v0.9 in real Chrome: autofill inside an iframe (matched to the frame's own
// site), "update password?" on a change-password form, and passwordrules for new passwords.
import test from 'node:test';
import assert from 'node:assert/strict';
import { LOGIN_PAGE, launchExtension, send, setupVault, shadowButtons, sleep, waitForShadowButtons } from './harness.js';

const MASTER = 'e2e correct horse battery 42';
const FRAME_SITE = 'https://auth.example.test/';
const TOP = 'https://shop.example.test/';

let browser;
let extPage;
let sitePage;

test.before(async () => {
  ({ browser, extPage, sitePage } = await launchExtension());
  const { page } = await setupVault(extPage, MASTER);
  const saved = await send(page, 'save', { entry: { title: 'Auth', username: 'frame-user@example.test', password: 'Frame-pass-123', url: FRAME_SITE } });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  await page.close();
});

test.after(async () => {
  await browser?.close();
});

const framed = (inner, style = '') => `<!doctype html><html><body style="margin:0"><h1>Shop</h1>
  <div style="${style}"><iframe id="sso" src="${inner}" style="width:600px;height:400px;border:0"></iframe></div></body></html>`;

test('a login is offered and filled inside an iframe of its own site, not the page around it', async () => {
  const page = await sitePage(TOP, (url) => (url.startsWith(FRAME_SITE) ? LOGIN_PAGE : framed(`${FRAME_SITE}frame`)));
  const frame = page.frames().find((f) => f.url().startsWith(FRAME_SITE));
  assert.ok(frame, 'the frame loaded');
  await frame.waitForSelector('#user');
  await frame.click('#user');
  const items = await waitForShadowButtons(page, 'item', 6000, frame);
  assert.equal(items.length, 1, 'the frame site\'s login is offered');
  await sleep(500);
  await page.mouse.click(items[0].x, items[0].y);
  await frame.waitForFunction(() => document.querySelector('#pw').value !== '', { timeout: 6000 });
  assert.equal(await frame.$eval('#pw', (i) => i.value), 'Frame-pass-123');
  await page.close();
});

test('nothing is filled into a frame the page has made see-through', async () => {
  const page = await sitePage(TOP, (url) => (url.startsWith(FRAME_SITE) ? LOGIN_PAGE : framed(`${FRAME_SITE}frame`, 'opacity:0.05')));
  const frame = page.frames().find((f) => f.url().startsWith(FRAME_SITE));
  await frame.waitForSelector('#user');
  await frame.click('#user');
  // The frame cannot see the page fading it out, so its list still appears; the browser's
  // visibility check (IntersectionObserver v2) stops the fill when it is clicked.
  const items = await waitForShadowButtons(page, 'item', 4000, frame);
  assert.equal(items.length, 1, 'the list is shown, so the click below really tries to fill');
  await sleep(500);
  await page.mouse.click(items[0].x, items[0].y);
  await sleep(1500);
  assert.equal(await frame.$eval('#pw', (i) => i.value), '', 'nothing was filled');
  await page.close();
});

test('a frame of another site gets nothing from the logins of the page around it', async () => {
  const page = await sitePage(FRAME_SITE, (url) => (url.startsWith('https://ads.example.test/') ? LOGIN_PAGE : framed('https://ads.example.test/frame')));
  const frame = page.frames().find((f) => f.url().startsWith('https://ads.example.test/'));
  await frame.waitForSelector('#user');
  await frame.click('#user');
  await sleep(1500);
  assert.equal((await shadowButtons(page, 'item', frame)).length, 0, 'no login offered');
  await page.close();
});

test('a change-password form offers to update the saved login (found by its old password)', async () => {
  const html = `<!doctype html><html><body><form id="f" onsubmit="event.preventDefault()" style="margin:40px">
    <input id="cur" type="password" autocomplete="current-password"><br>
    <input id="new" type="password" autocomplete="new-password"><br>
    <input id="again" type="password" autocomplete="new-password"><br>
    <button id="go" type="submit">Change password</button></form></body></html>`;
  const page = await sitePage(`${FRAME_SITE}account/password`, html);
  await page.type('#cur', 'Frame-pass-123');
  await page.type('#new', 'Frame-pass-NEW-456');
  await page.type('#again', 'Frame-pass-NEW-456');
  await page.keyboard.press('Escape'); // close the "suggest a password" list over the button
  await page.click('#go');
  const [save] = await waitForShadowButtons(page, 'primary', 6000);
  assert.ok(save, 'the update offer is shown');
  await sleep(500);
  await page.mouse.click(save.x, save.y);
  await sleep(800);
  const ext = await extPage('options/options.html');
  const { entries } = await send(ext, 'list');
  const login = entries.find((e) => e.username === 'frame-user@example.test');
  const { entry } = await send(ext, 'get', { id: login.id });
  assert.equal(entry.password, 'Frame-pass-NEW-456');
  assert.equal(entry.passwordHistory[0].password, 'Frame-pass-123');
  assert.equal(entries.filter((e) => e.type === 'login').length, 1, 'updated, not saved as a new login');
  await Promise.all([page.close(), ext.close()]);
});

test('a suggested password keeps the field\'s passwordrules and maxlength', async () => {
  const html = `<!doctype html><html><body><form style="margin:40px"><input type="email"><br>
    <input id="target" type="password" autocomplete="new-password" maxlength="14"
      passwordrules="minlength: 10; required: lower; required: upper; required: digit; allowed: [-_]"><br>
    <input type="password" autocomplete="new-password"><button>Sign up</button></form></body></html>`;
  const page = await sitePage('https://rules.example.test/signup', html);
  await page.focus('#target');
  const [gen] = await waitForShadowButtons(page, 'gen');
  assert.ok(gen, 'offers a new password');
  await sleep(500);
  await page.mouse.click(gen.x, gen.y);
  await page.waitForFunction(() => document.querySelector('#target').value.length > 0, { timeout: 5000 });
  const pw = await page.$eval('#target', (i) => i.value);
  assert.equal(pw.length, 14);
  assert.match(pw, /^[A-Za-z0-9_-]+$/);
  assert.match(pw, /[a-z]/);
  assert.match(pw, /[A-Z]/);
  assert.match(pw, /[0-9]/);
  await page.close();
});

test('passkeys are offered in the login field\'s list when the site asks for them (conditional mediation)', async () => {
  const PK_SITE = 'https://passkey.example.test/';
  const ext = await extPage('options/options.html');
  // A passkey for the site, made the way SecureVault's passkey window makes one.
  const passkey = await ext.evaluate(async () => {
    const { createPasskey } = await import('/lib/passkey.js');
    const { passkey: p } = await createPasskey({
      rpId: 'passkey.example.test', rpName: 'Passkey Example', userHandle: 'dXNlci0x', userName: 'pk-user@example.test',
      userDisplayName: 'PK User', challenge: 'Y2hhbGxlbmdlLWNoYWxsZW5nZQ', origin: 'https://passkey.example.test',
    });
    return p;
  });
  const saved = await send(ext, 'save', { entry: { title: 'Passkey Example', url: PK_SITE, username: 'pk-user@example.test', password: '', passkeys: [passkey] } });
  assert.equal(saved.ok, true, JSON.stringify(saved));

  const html = `<!doctype html><html><body><form style="margin:40px">
    <input id="user" type="text" autocomplete="username webauthn"><br><input id="pw" type="password"><button>Sign in</button></form>
    <script>
      window.result = null;
      navigator.credentials.get({ mediation: 'conditional', publicKey: { challenge: new Uint8Array(32).fill(7), rpId: 'passkey.example.test' } })
        .then((c) => { window.result = { id: c.id, type: c.type, user: new TextDecoder().decode(c.response.userHandle) }; })
        .catch((e) => { window.result = { error: e.name }; });
    </script></body></html>`;
  const page = await sitePage(`${PK_SITE}login`, html);
  await sleep(800); // the page's conditional request reaches SecureVault
  await page.click('#user');
  const items = await waitForShadowButtons(page, 'item', 6000);
  assert.ok(items.length >= 1, 'the passkey is offered');
  await sleep(500);
  await page.mouse.click(items[0].x, items[0].y);
  await page.waitForFunction(() => window.result, { timeout: 8000 });
  const result = await page.evaluate(() => window.result);
  assert.equal(result.error, undefined, JSON.stringify(result));
  assert.equal(result.id, passkey.credentialId);
  assert.equal(result.user, 'user-1');
  await Promise.all([page.close(), ext.close()]);
});
