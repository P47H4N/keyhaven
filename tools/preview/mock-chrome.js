// DEV ONLY: a fake chrome.* API so popup/options can be previewed in a normal browser tab.
// The real service worker module runs in the same page and answers messages.
(() => {
  const ID = 'previewextension';
  const makeArea = (prefix) => {
    const load = () => JSON.parse(localStorage.getItem(prefix) || '{}');
    const save = (d) => localStorage.setItem(prefix, JSON.stringify(d));
    return {
      async get(k) {
        const d = load();
        if (k == null) return d;
        const keys = Array.isArray(k) ? k : typeof k === 'string' ? [k] : Object.keys(k);
        return Object.fromEntries(keys.filter((x) => x in d).map((x) => [x, d[x]]));
      },
      async set(o) { save({ ...load(), ...JSON.parse(JSON.stringify(o)) }); },
      async remove(k) { const d = load(); [].concat(k).forEach((x) => delete d[x]); save(d); },
    };
  };
  const noopEvent = { addListener() {} };
  let handler = null;
  let chromeSaving = true;
  const params = new URLSearchParams(location.search);
  const tabUrl = params.get('tab') || 'https://www.paypal.com/signin';

  const chrome = {
    runtime: {
      id: ID,
      getURL: (p) => `${location.origin}/${p}`,
      getManifest: () => ({ version: params.get('v') || '0.10.0', name: 'Keyhaven' }),
      onMessage: { addListener(fn) { handler = fn; } },
      onInstalled: noopEvent,
      sendMessage(msg) {
        return new Promise((resolve) => handler(msg, { id: ID, url: location.href }, resolve));
      },
    },
    storage: { local: makeArea('mock-local'), session: makeArea('mock-session'), onChanged: noopEvent },
    alarms: { async create() {}, async clear() {}, async get() { return null; }, onAlarm: noopEvent },
    downloads: {
      async download({ filename }) { console.log('[mock] download', filename); return Math.floor(Math.random() * 1e6); },
      async removeFile() {}, async erase() {},
    },
    action: {
      async setBadgeText({ text }) { window.__badge = text; console.log('[mock] badge', JSON.stringify(text)); },
      async setBadgeBackgroundColor() {},
      async setBadgeTextColor() {},
      async openPopup() {},
    },
    idle: { onStateChanged: noopEvent },
    tabs: {
      async query() { return [{ id: 1, url: tabUrl }]; },
      async get(id) { return { id, url: tabUrl }; },
      async create({ url }) { console.log('[mock] open tab', url); },
      async sendMessage(tabId, msg) { console.log('[mock] fill sent to tab', tabId, msg.site); },
      // A "page" showing a website's 2FA setup QR code, for the authenticator's scan button.
      async captureVisibleTab() {
        const { qrEncode } = await import('/lib/qr.js');
        const q = qrEncode(params.get('qr') || 'otpauth://totp/Example:alice%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=Example');
        const c = document.createElement('canvas');
        c.width = 900; c.height = 600;
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#f2f4f8'; ctx.fillRect(0, 0, 900, 600);
        ctx.fillStyle = '#fff'; ctx.fillRect(300, 120, 300, 300);
        ctx.fillStyle = '#000';
        const s = 6;
        for (let y = 0; y < q.size; y++) for (let x = 0; x < q.size; x++) if (q.get(x, y)) ctx.fillRect(330 + x * s, 150 + y * s, s, s);
        ctx.font = '20px sans-serif'; ctx.fillText('Scan this code with your authenticator app', 250, 470);
        return c.toDataURL('image/png');
      },
      onRemoved: noopEvent,
    },
    scripting: { async executeScript() {} },
    privacy: {
      services: {
        passwordSavingEnabled: {
          async get() { return { value: chromeSaving, levelOfControl: 'controllable_by_this_extension' }; },
          async set({ value }) { chromeSaving = value; },
        },
      },
    },
    permissions: { async request() { return true; }, async remove() { return true; } },
    browsingData: { async removePasswords() { console.log('[mock] removePasswords'); } },
  };
  Object.defineProperty(window, 'chrome', { value: chrome, configurable: true, writable: true });
})();
