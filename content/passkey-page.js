// SecureVault passkeys: runs in the page's own JavaScript world (manifest "world": "MAIN").
// It wraps navigator.credentials.create() / get() so a site's passkey request can be answered
// by SecureVault. It holds no secrets and makes no decisions: it forwards the request to
// passkey-relay.js (the extension's isolated world), which asks the service worker. The user
// approves or declines in SecureVault's own window. If SecureVault does not take the request
// (no matching passkey, the user picks "another device", an unsupported algorithm),
// the browser's own passkey dialog runs exactly as before.
(() => {
  if (location.protocol !== 'https:' || window.top !== window) return;
  const creds = navigator.credentials;
  if (!creds || typeof creds.create !== 'function' || typeof window.PublicKeyCredential !== 'function') return;
  if (creds.create.__secureVault) return;

  const nativeCreate = creds.create.bind(creds);
  const nativeGet = creds.get.bind(creds);

  // ---------- bytes ----------
  const bytesOf = (src) => {
    if (src instanceof ArrayBuffer) return new Uint8Array(src);
    if (ArrayBuffer.isView(src)) return new Uint8Array(src.buffer, src.byteOffset, src.byteLength);
    return null;
  };
  const b64u = (src) => {
    const b = bytesOf(src);
    if (!b) return null;
    let s = '';
    for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  };
  const buf = (s) => {
    const t = String(s).replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(t + '==='.slice((t.length + 3) % 4));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out.buffer;
  };
  const str = (v, max = 500) => (v == null ? '' : String(v).slice(0, max));
  const list = (v) => (Array.isArray(v) ? v : []);

  // ---------- requests out, answers in ----------
  let seq = 0;
  const waiting = new Map();
  window.addEventListener('message', (ev) => {
    if (ev.source !== window || ev.data?.__secureVault !== 'pk-res') return;
    const w = waiting.get(ev.data.id);
    if (!w) return;
    waiting.delete(ev.data.id);
    w(ev.data);
  });

  function ask(kind, options, signal) {
    return new Promise((resolve) => {
      const id = `${Date.now().toString(36)}-${++seq}`;
      waiting.set(id, resolve);
      window.postMessage({ __secureVault: 'pk-req', id, kind, options }, location.origin);
      signal?.addEventListener('abort', () => {
        if (!waiting.has(id)) return;
        waiting.delete(id);
        window.postMessage({ __secureVault: 'pk-req', id, kind: 'cancel' }, location.origin);
        resolve({ aborted: true });
      }, { once: true });
    });
  }

  function createOptions(pk) {
    return {
      rp: { id: str(pk.rp?.id, 253), name: str(pk.rp?.name, 200) },
      user: { id: b64u(pk.user?.id), name: str(pk.user?.name), displayName: str(pk.user?.displayName) },
      challenge: b64u(pk.challenge),
      pubKeyCredParams: list(pk.pubKeyCredParams).map((p) => ({ type: str(p?.type, 20), alg: Number(p?.alg) })),
      excludeCredentials: list(pk.excludeCredentials).map((c) => ({ id: b64u(c?.id) })).filter((c) => c.id),
      authenticatorSelection: {
        authenticatorAttachment: str(pk.authenticatorSelection?.authenticatorAttachment, 30),
        residentKey: str(pk.authenticatorSelection?.residentKey, 30),
        userVerification: str(pk.authenticatorSelection?.userVerification, 30),
      },
      timeout: Number(pk.timeout) || 0,
      credProps: !!pk.extensions?.credProps,
    };
  }

  function getOptions(pk, mediation) {
    return {
      rpId: str(pk.rpId, 253),
      challenge: b64u(pk.challenge),
      allowCredentials: list(pk.allowCredentials).map((c) => ({ id: b64u(c?.id) })).filter((c) => c.id),
      userVerification: str(pk.userVerification, 30),
      timeout: Number(pk.timeout) || 0,
      mediation: str(mediation, 30),
    };
  }

  // ---------- answers that look and behave like the browser's own objects ----------
  const define = (obj, props) => {
    for (const [k, v] of Object.entries(props)) Object.defineProperty(obj, k, { value: v, enumerable: typeof v !== 'function', configurable: true });
    return obj;
  };

  function credentialFrom(r, kind) {
    const res = r.response;
    let response;
    if (kind === 'create') {
      const authData = buf(res.authenticatorData);
      const spki = buf(res.publicKey);
      response = define(Object.create(window.AuthenticatorAttestationResponse.prototype), {
        clientDataJSON: buf(res.clientDataJSON),
        attestationObject: buf(res.attestationObject),
        getTransports: () => [...res.transports],
        getAuthenticatorData: () => authData.slice(0),
        getPublicKey: () => spki.slice(0),
        getPublicKeyAlgorithm: () => res.publicKeyAlgorithm,
      });
    } else {
      response = define(Object.create(window.AuthenticatorAssertionResponse.prototype), {
        clientDataJSON: buf(res.clientDataJSON),
        authenticatorData: buf(res.authenticatorData),
        signature: buf(res.signature),
        userHandle: res.userHandle ? buf(res.userHandle) : null,
      });
    }
    const ext = r.clientExtensionResults || {};
    return define(Object.create(window.PublicKeyCredential.prototype), {
      id: r.id,
      rawId: buf(r.rawId),
      type: 'public-key',
      authenticatorAttachment: r.authenticatorAttachment || 'platform',
      response,
      getClientExtensionResults: () => JSON.parse(JSON.stringify(ext)),
      toJSON: () => JSON.parse(JSON.stringify({ id: r.id, rawId: r.rawId, type: 'public-key', authenticatorAttachment: r.authenticatorAttachment, response: res, clientExtensionResults: ext })),
    });
  }

  async function handle(kind, options, fallback) {
    const signal = options.signal;
    if (signal?.aborted) throw signal.reason ?? new DOMException('The operation was aborted.', 'AbortError');
    let request;
    try {
      request = kind === 'create' ? createOptions(options.publicKey) : getOptions(options.publicKey, options.mediation);
    } catch {
      return fallback();
    }
    if (!request.challenge || (kind === 'create' && !request.user.id)) return fallback();
    const r = await ask(kind, request, signal);
    if (r.aborted) throw signal?.reason ?? new DOMException('The operation was aborted.', 'AbortError');
    if (r.result) return credentialFrom(r.result, kind);
    if (r.error) throw new DOMException(r.message || 'The operation either timed out or was not allowed.', r.error);
    return fallback(); // SecureVault did not take it: the browser's own dialog
  }

  const wrappedCreate = function create(options) {
    if (!options?.publicKey) return nativeCreate(options);
    return handle('create', options, () => nativeCreate(options));
  };
  const wrappedGet = function get(options) {
    if (!options?.publicKey) return nativeGet(options);
    return handle('get', options, () => nativeGet(options));
  };
  Object.defineProperty(wrappedCreate, '__secureVault', { value: true });
  try {
    Object.defineProperty(creds, 'create', { value: wrappedCreate, configurable: true, writable: true });
    Object.defineProperty(creds, 'get', { value: wrappedGet, configurable: true, writable: true });
  } catch { /* the page froze navigator.credentials: leave it alone */ }
})();
