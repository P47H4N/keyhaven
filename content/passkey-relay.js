// SecureVault passkeys: the extension-side half of passkey-page.js (isolated world, top frame).
// Carries a page's passkey request to the service worker and the answer back. Requests are
// keyed by an id made here, so one tab's requests never mix with another's.
(() => {
  if (window.__secureVaultPasskeyRelay || location.protocol !== 'https:' || window.top !== window) return;
  window.__secureVaultPasskeyRelay = true;

  const ours = new Map(); // page id → relay id
  const rid = () => crypto.getRandomValues(new Uint32Array(4)).join('-');

  function send(msg) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (res) => { void chrome.runtime.lastError; resolve(res || { ok: false }); });
      } catch {
        resolve({ ok: false }); // extension reloaded: this old script is orphaned
      }
    });
  }

  window.addEventListener('message', async (ev) => {
    if (ev.source !== window || ev.data?.__secureVault !== 'pk-req') return;
    const { id, kind, options } = ev.data;
    if (typeof id !== 'string' || id.length > 60) return;
    if (kind === 'cancel') {
      const reqId = ours.get(id);
      if (reqId) send({ type: 'cs:passkeyCancel', reqId });
      return;
    }
    if (kind !== 'create' && kind !== 'get') return;
    const reqId = rid();
    ours.set(id, reqId);
    const res = await send({ type: 'cs:passkey', reqId, kind, options });
    ours.delete(id);
    // Anything but a clear answer (worker restarted, extension off) → the browser's own dialog.
    const out = res.ok && res.result ? { result: res.result }
      : res.ok && res.error ? { error: res.error, message: res.message }
        : { fallback: true };
    window.postMessage({ __secureVault: 'pk-res', id, ...out }, location.origin);
  });
})();
