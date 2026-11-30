// A small in-memory chrome.* for testing the service worker's message handlers in Node.
// Only what background/*.js touches; anything else throws, so a test notices it.
// Import this before any background module (it sets globalThis.chrome).

const ID = 'testextension';
const ORIGIN = `chrome-extension://${ID}/`;

function area() {
  let data = {};
  return {
    async get(k) {
      if (k == null) return structuredClone(data);
      const keys = Array.isArray(k) ? k : typeof k === 'string' ? [k] : Object.keys(k);
      return structuredClone(Object.fromEntries(keys.filter((x) => x in data).map((x) => [x, data[x]])));
    },
    async set(o) { data = { ...data, ...structuredClone(o) }; },
    async remove(k) { for (const x of [].concat(k)) delete data[x]; },
    async clear() { data = {}; },
    _dump: () => data,
  };
}

const event = () => ({ addListener() {}, removeListener() {} });

export const tabs = new Map(); // tabId → { id, url }
export const sentToTabs = [];
export const notifications = [];

globalThis.chrome = {
  runtime: {
    id: ID,
    getURL: (p = '') => ORIGIN + p.replace(/^\//, ''),
    getManifest: () => ({ version: '0.9.0' }),
    onMessage: event(), onInstalled: event(), onStartup: event(),
    getContexts: async () => [],
    lastError: undefined,
  },
  storage: { local: area(), session: area(), onChanged: event() },
  alarms: {
    _list: new Map(),
    async create(name, info) { this._list.set(name, info); },
    async clear(name) { return this._list.delete(name); },
    async get(name) { return this._list.get(name) ? { name, ...this._list.get(name) } : undefined; },
    onAlarm: event(),
  },
  action: { async setBadgeText() {}, async setBadgeBackgroundColor() {}, async setBadgeTextColor() {} },
  tabs: {
    async get(id) { const t = tabs.get(id); if (!t) throw new Error('no tab'); return t; },
    async query() { return [...tabs.values()]; },
    async sendMessage(tabId, msg) { sentToTabs.push({ tabId, msg }); return { ok: true }; },
    async create(o) { return o; },
    async remove() {},
    onRemoved: event(),
  },
  windows: { async create() { return { id: 1 }; }, async remove() {}, async get() { return {}; }, onRemoved: event() },
  scripting: { async executeScript() {} },
  privacy: { services: { passwordSavingEnabled: { async get() { return { value: false, levelOfControl: 'controlled_by_this_extension' }; }, async set() {} } } },
  contextMenus: { removeAll(cb) { cb?.(); }, create() {}, onClicked: event() },
  idle: { onStateChanged: event() },
  notifications: { async create(id, o) { notifications.push({ id, ...o }); }, async clear() {}, onClicked: event(), onButtonClicked: event() },
  permissions: { async contains() { return false; }, async request() { return true; }, async remove() { return true; } },
};

/** Sender objects as Chrome builds them. */
export const PAGE = { id: ID, url: `${ORIGIN}options/options.html` };
export const tab = (id, url, frameId = 0, frameUrl = url) => {
  tabs.set(id, { id, url });
  return { id: ID, tab: { id, url }, frameId, url: frameUrl, origin: new URL(frameUrl).origin };
};

export async function resetStorage() {
  await chrome.storage.local.clear();
  await chrome.storage.session.clear();
  chrome.alarms._list.clear();
  sentToTabs.length = 0;
  notifications.length = 0;
}
