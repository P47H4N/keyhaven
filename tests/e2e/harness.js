// Shared helpers for driving the built extension in Chrome for Testing (Puppeteer).
// Used by the end-to-end tests and by tools/store-images.mjs.
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer';

export const EXT = fileURLToPath(new URL('../../dist/chrome', import.meta.url));

export const LOGIN_PAGE = `<!doctype html><html><head><title>Sign in</title></head><body>
  <form id="f" action="/session" method="post" style="margin:40px">
    <label>Email <input id="user" name="email" type="email" autocomplete="username"></label><br>
    <label>Password <input id="pw" name="password" type="password" autocomplete="current-password"></label><br>
    <button type="submit">Sign in</button>
  </form></body></html>`;

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Launch Chrome with the extension. Returns helpers bound to that browser.
 * `errors` collects page errors and console errors from extension pages.
 */
export async function launchExtension({ headless = !process.env.HEADFUL, viewport = null } = {}) {
  const browser = await puppeteer.launch({
    headless,
    pipe: true,
    enableExtensions: [EXT],
    defaultViewport: viewport,
    args: process.env.CI ? ['--no-sandbox'] : [],
  });
  const sw = await browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().endsWith('/background/service-worker.js'));
  const extId = new URL(sw.url()).host;
  // Close the setup tab the extension opens by itself on install.
  await sleep(500);
  for (const p of await browser.pages()) if (p.url().startsWith(`chrome-extension://${extId}/`)) await p.close();

  const errors = [];

  async function extPage(path) {
    const page = await browser.newPage();
    page.on('pageerror', (e) => errors.push(`${path}: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`${path}: ${m.text()}`); });
    await page.goto(`chrome-extension://${extId}/${path}`);
    await page.bringToFront(); // background tabs get no animation frames, so clicks would wait forever
    return page;
  }

  /**
   * A fake HTTPS site: every document request gets `html`, other requests an empty 204.
   * `html` may be a function of the URL, to serve a page and the frames inside it.
   */
  async function sitePage(url, html = LOGIN_PAGE) {
    const page = await browser.newPage();
    await page.setRequestInterception(true);
    page.on('request', (req) => {
      if (req.url().startsWith('https://') && req.resourceType() === 'document') {
        req.respond({ status: 200, contentType: 'text/html', body: typeof html === 'function' ? html(req.url()) : html });
      } else if (req.url().startsWith('https://')) {
        req.respond({ status: 204, body: '' });
      } else req.continue();
    });
    await page.goto(url);
    await page.bringToFront();
    return page;
  }

  return { browser, extId, errors, extPage, sitePage };
}

/** Send a message to the service worker from an extension page. */
export const send = (page, type, payload = {}) => page.evaluate((m) => chrome.runtime.sendMessage(m), { type, ...payload });

/** Wait until `sel` is shown (not [hidden]). */
export const visible = (page, sel) => page.waitForSelector(`${sel}:not([hidden])`, { visible: true, timeout: 20000 });

/** Run the first-run wizard on the vault page with `master`. */
export async function setupVault(extPage, master, { onRecoveryWords } = {}) {
  const page = await extPage('options/options.html');
  await visible(page, '#setupStep1');
  await page.type('#newPw', master);
  await page.type('#newPw2', master);
  await page.click('#setupCreate');
  await visible(page, '#setupStep2');
  const words = await page.$$eval('#recoveryWords li', (li) => li.map((x) => x.textContent.trim()).filter(Boolean));
  const nextDisabled = await page.$eval('#setupStep2Next', (b) => b.disabled);
  if (onRecoveryWords) await onRecoveryWords(page);
  await page.click('#wroteDown');
  await page.click('#setupStep2Next');
  await visible(page, '#setupStep3');
  await page.click('#setupSkip');
  await visible(page, '#viewApp');
  return { page, words, nextDisabled };
}

/**
 * Centres of the buttons with class `cls` inside SecureVault's closed shadow root (via DevTools).
 * For a cross-site iframe (its own process), pass the frame: its DevTools session is used and
 * the centres are moved by the iframe element's position, so they are page coordinates.
 */
export async function shadowButtons(page, cls, frame = null) {
  let cdp;
  let dx = 0;
  let dy = 0;
  if (frame) {
    const target = page.browser().targets().find((t) => t.url() === frame.url() && t.type() !== 'page');
    cdp = target ? await target.createCDPSession() : await page.createCDPSession();
    const box = await (await frame.frameElement()).boundingBox();
    if (target) { dx = box.x; dy = box.y; }
  } else {
    cdp = await page.createCDPSession();
  }
  const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
  const found = [];
  const hasClass = (n) => {
    const a = n.attributes || [];
    for (let i = 0; i < a.length; i += 2) if (a[i] === 'class' && a[i + 1].split(/\s+/).includes(cls)) return true;
    return false;
  };
  const walk = (n) => {
    if (n.nodeName === 'BUTTON' && hasClass(n)) found.push(n);
    for (const c of [...(n.children || []), ...(n.shadowRoots || []), ...(n.contentDocument ? [n.contentDocument] : [])]) walk(c);
  };
  walk(root);
  const out = [];
  for (const n of found) {
    const { model } = await cdp.send('DOM.getBoxModel', { backendNodeId: n.backendNodeId });
    const q = model.border;
    out.push({ x: (q[0] + q[4]) / 2 + dx, y: (q[1] + q[5]) / 2 + dy });
  }
  await cdp.detach();
  return out;
}

export async function waitForShadowButtons(page, cls, timeout = 5000, frame = null) {
  const end = Date.now() + timeout;
  for (;;) {
    const b = await shadowButtons(page, cls, frame);
    if (b.length || Date.now() > end) return b;
    await sleep(150);
  }
}
