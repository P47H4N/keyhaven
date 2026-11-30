// Local error log. Unexpected errors (not "wrong password" and other expected codes) are kept in
// chrome.storage.local so a user can copy them into a bug report. Nothing is ever sent anywhere.
// Messages are cleaned first: URLs, e-mail addresses and long tokens (keys, hashes, base64) are
// replaced, and every field is cut short, so a log can never carry a secret or a browsing history.

export const ERROR_LOG_KEY = 'errorLog';
export const ERROR_LOG_MAX = 100;

// Errors the extension raises on purpose carry an UPPER_SNAKE code (WRONG_PASSWORD, LOCKED,
// NOT_FOUND, ...): they are answers, not bugs. Only other exceptions are logged.
const PLANNED = /^[A-Z][A-Z0-9_]{2,}$/;

/** Remove anything that could identify a site, a person or a secret, and cut to `max` characters. */
export function scrub(text, max = 300) {
  return String(text ?? '')
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s'"<>)]+/gi, '<url>')
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '<email>')
    .replace(/[A-Za-z0-9+/_=-]{24,}/g, '<redacted>')
    .replace(/\b\d{6,}\b/g, '<number>')
    .slice(0, max);
}

/** True for errors worth logging (an unexpected exception, not a planned error code). */
export function isUnexpected(err) {
  const code = err?.code ?? (typeof err === 'string' ? err : err?.message);
  return !(typeof code === 'string' && PLANNED.test(code));
}

/** One log row from an Error, a rejection reason or an ErrorEvent. */
export function toEntry(where, err, { now = Date.now(), version = '', ua = '' } = {}) {
  const e = err?.error ?? err?.reason ?? err; // ErrorEvent / PromiseRejectionEvent
  const message = e instanceof Error ? `${e.name}: ${e.message}` : typeof e === 'string' ? e : (e?.message ?? JSON.stringify(e ?? null));
  // Only "function (file:line)" frames, never full extension URLs.
  const stack = typeof e?.stack === 'string'
    ? e.stack.split('\n').slice(1, 6).map((l) => l.trim().replace(/\(?[a-z-]+:\/\/[^/]+\//gi, '(').replace(/\)$/, '')).join(' | ')
    : '';
  return {
    at: now,
    where: scrub(where, 40),
    code: e?.code ? scrub(e.code, 40) : '',
    message: scrub(message),
    stack: scrub(stack, 500),
    version: scrub(version, 20),
    ua: scrub(ua, 80),
  };
}

/** @returns {{ get: () => Promise<any[]>, set: (list: any[]) => Promise<void> } | undefined} */
function defaultStore() {
  const area = globalThis.chrome?.storage?.local;
  return area && {
    get: async () => /** @type {any[]} */ ((await area.get(ERROR_LOG_KEY))[ERROR_LOG_KEY] || []),
    set: (list) => area.set({ [ERROR_LOG_KEY]: list }),
  };
}

function context() {
  let version = '';
  try { version = globalThis.chrome?.runtime?.getManifest?.().version || ''; } catch {}
  const m = String(globalThis.navigator?.userAgent || '').match(/(Firefox|Edg|Chrome)\/(\d+)/);
  return { version, ua: m ? `${m[1] === 'Edg' ? 'Edge' : m[1]} ${m[2]}` : '' };
}

let writing = Promise.resolve();

/** Append an error (if unexpected). Never throws. */
export function logError(where, err, store = defaultStore()) {
  if (!store || !isUnexpected(err?.error ?? err?.reason ?? err)) return writing;
  const entry = toEntry(where, err, { ...context() });
  writing = writing.then(async () => {
    const list = await store.get();
    list.push(entry);
    await store.set(list.slice(-ERROR_LOG_MAX));
  }).catch(() => {});
  return writing;
}

export async function readErrorLog(store = defaultStore()) {
  return store ? store.get() : [];
}

export async function clearErrorLog(store = defaultStore()) {
  if (store) await store.set([]);
}

/** Plain text for a bug report. */
export function formatErrorLog(list) {
  return list.map((e) => [
    new Date(e.at).toISOString(), e.version && `v${e.version}`, e.ua, e.where, e.code, e.message, e.stack && `@ ${e.stack}`,
  ].filter(Boolean).join('  ')).join('\n');
}

/** Catch uncaught errors and rejections on a page or in the service worker. */
export function installErrorLog(where, target = globalThis) {
  target.addEventListener?.('error', (ev) => { logError(where, ev); });
  target.addEventListener?.('unhandledrejection', (ev) => { logError(where, ev); });
}
