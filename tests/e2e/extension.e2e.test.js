// End-to-end test: the built extension in real Chrome (Chrome for Testing via Puppeteer).
//   npm run e2e            (builds dist/chrome first)
//   HEADFUL=1 npm run e2e  (watch it)
// Covers: first-run setup with recovery words, saving a login, autofill on the exact HTTPS
// site after a real click, no autofill on another site, locking, unlocking, and the Help and
// What's new pages. Websites are served by request interception, so no network is needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readdirSync, readFileSync } from 'node:fs';
import { launchExtension, send, setupVault, shadowButtons, waitForShadowButtons } from './harness.js';

const MASTER = 'e2e correct horse battery 42';
const SITE = 'https://login.example.test/';
const OTHER = 'https://login.evil-example.test/';

let browser;
let extPage;
let sitePage;
let pageErrors = [];

test.before(async () => {
  ({ browser, extPage, sitePage, errors: pageErrors } = await launchExtension());
});

test.after(async () => {
  await browser?.close();
});

test('first run: create the vault and see the 24 recovery words once', async () => {
  const { page, words, nextDisabled } = await setupVault(extPage, MASTER);
  assert.equal(words.length, 24);
  assert.equal(nextDisabled, true, 'next stays disabled until confirmed');
  const st = await send(page, 'status');
  assert.equal(st.ok, true);
  assert.equal(st.unlocked, true);
  await page.close();
});

test('a saved login is filled on its own site after a click, and nowhere else', async () => {
  const ext = await extPage('options/options.html');
  const saved = await send(ext, 'save', {
    entry: { type: 'login', title: 'Example', username: 'rakib@example.test', password: 'Tr0ub4dor&3-e2e', url: SITE },
  });
  assert.equal(saved.ok, true, JSON.stringify(saved));

  const site = await sitePage(SITE);
  await site.click('#user');
  const items = await waitForShadowButtons(site, 'item');
  assert.equal(items.length, 1, 'one matching login offered');
  await new Promise((r) => setTimeout(r, 500)); // the list must be on screen a moment before a click counts
  await site.mouse.click(items[0].x, items[0].y);
  await site.waitForFunction(() => document.querySelector('#pw').value !== '', { timeout: 5000 });
  assert.equal(await site.$eval('#user', (i) => i.value), 'rakib@example.test');
  assert.equal(await site.$eval('#pw', (i) => i.value), 'Tr0ub4dor&3-e2e');

  const other = await sitePage(OTHER);
  await other.click('#user');
  await new Promise((r) => setTimeout(r, 1200));
  assert.equal((await shadowButtons(other, 'item')).length, 0, 'no login offered on a different site');
  assert.equal(await other.$eval('#pw', (i) => i.value), '');

  await Promise.all([site.close(), other.close(), ext.close()]);
});

test('locking hides everything; the right master password unlocks again', async () => {
  const ext = await extPage('options/options.html');
  await send(ext, 'lock', { full: true });
  assert.equal((await send(ext, 'status')).unlocked, false);
  const listed = await send(ext, 'list');
  assert.equal(listed.ok, false);
  assert.equal(listed.error, 'LOCKED');

  const site = await sitePage(SITE);
  await site.click('#user');
  await new Promise((r) => setTimeout(r, 1200));
  assert.equal((await shadowButtons(site, 'item')).length, 0, 'nothing offered while locked');

  // The "vault is locked" hint sits over the password field; a click there must still reach it.
  const box = await (await site.$('#pw')).boundingBox();
  await site.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await site.keyboard.type('typed by hand');
  assert.equal(await site.$eval('#pw', (i) => i.value), 'typed by hand', 'the locked hint does not block the field under it');

  const wrong = await send(ext, 'unlock', { password: 'not the password at all' });
  assert.equal(wrong.ok, false);
  assert.equal(wrong.error, 'WRONG_PASSWORD');
  await new Promise((r) => setTimeout(r, 1100)); // brute-force delay after a wrong try
  const right = await send(ext, 'unlock', { password: MASTER });
  assert.equal(right.ok, true, JSON.stringify(right));
  await Promise.all([site.close(), ext.close()]);
});

test('Help and What\'s new pages render, and nothing logged an unexpected error', async () => {
  const help = await extPage('pages/help.html');
  assert.equal(await help.$eval('#version', (d) => d.textContent), (await help.evaluate(() => chrome.runtime.getManifest().version)));
  assert.ok((await help.$$('.faq details')).length >= 5);
  const log = await help.evaluate(async () => (await chrome.storage.local.get('errorLog')).errorLog || []);
  assert.deepEqual(log, [], `error log: ${JSON.stringify(log)}`);

  const news = await extPage('pages/whatsnew.html');
  assert.ok((await news.$$('#releases li')).length >= 1);
  await Promise.all([help.close(), news.close()]);
  assert.deepEqual(pageErrors, []);
});

// Login-page shapes seen in the wild (tests/e2e/fixtures). Each file says what must happen in
// <meta name="kh-expect">: fill (username + password), fill-username, fill-password, generate
// (sign-up: a new password is offered first and fills both fields) or nofill (clickjacking tricks).
const FIXTURES = fileURLToPath(new URL('./fixtures/', import.meta.url));

for (const file of readdirSync(FIXTURES).filter((f) => f.endsWith('.html')).sort()) {
  test(`fixture ${file}`, async () => {
    const html = readFileSync(FIXTURES + file, 'utf8');
    const expect = html.match(/name="kh-expect" content="([\w-]+)"/)[1];
    const page = await sitePage(`${SITE}${file}`, html);
    await page.focus('#target');
    const values = () => page.$$eval('input', (l) => l.map((i) => i.value));

    if (expect === 'generate') {
      // A new strong password comes first. The saved login may follow: the same field kind also
      // covers change-password forms, where the current password is needed.
      const [gen] = await waitForShadowButtons(page, 'gen');
      assert.ok(gen, 'offers a new password');
      const [first] = await shadowButtons(page, 'item');
      assert.ok(first.y >= gen.y - 1 && first.y <= gen.y + 1, 'the new-password option is first');
      await new Promise((r) => setTimeout(r, 500));
      await page.mouse.click(gen.x, gen.y);
      await page.waitForFunction(() => document.querySelector('#target').value.length >= 16, { timeout: 5000 });
      const [pw, confirm] = await page.$$eval('input[type=password]', (l) => l.map((i) => i.value));
      assert.equal(pw, confirm, 'password and confirm get the same new password');
    } else if (expect === 'nofill') {
      const items = await waitForShadowButtons(page, 'item', 2000);
      if (items.length) {
        await new Promise((r) => setTimeout(r, 500));
        await page.mouse.click(items[0].x, items[0].y);
      }
      await new Promise((r) => setTimeout(r, 1000));
      assert.deepEqual((await values()).filter(Boolean), [], 'nothing was filled');
    } else {
      const items = await waitForShadowButtons(page, 'item');
      assert.equal(items.length, 1, 'the saved login is offered');
      await new Promise((r) => setTimeout(r, 500));
      await page.mouse.click(items[0].x, items[0].y);
      await page.waitForFunction(() => document.querySelector('#target').value !== '', { timeout: 5000 });
      if (expect === 'fill') assert.equal(await page.$eval('#pw', (i) => i.value), 'Tr0ub4dor&3-e2e');
      if (expect === 'fill-password') assert.equal(await page.$eval('#target', (i) => i.value), 'Tr0ub4dor&3-e2e');
      if (expect === 'fill-username') assert.equal(await page.$eval('#target', (i) => i.value), 'rakib@example.test');
    }
    await page.close();
  });
}
