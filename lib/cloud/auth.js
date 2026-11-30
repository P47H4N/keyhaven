// Google sign-in through chrome.identity.launchWebAuthFlow (works in Chrome, Edge, Brave
// and Firefox, unlike getAuthToken). Implicit flow: Google returns a short-lived access
// token (about 1 hour) and no refresh token, so nothing long-lived is ever stored. The token
// lives in storage.session (RAM, gone when the browser closes). When it runs out, a silent
// re-sign-in (prompt=none) gets a new one as long as the browser is still signed in to Google.

import { GOOGLE_CLIENT_ID, GOOGLE_SCOPES } from './config.js';
import { cloudError } from './gdrive.js';

const TOKEN_KEY = 'gdriveToken';

export const googleConfigured = () => !!GOOGLE_CLIENT_ID;
export const redirectUrl = () => chrome.identity?.getRedirectURL?.() || '';

/**
 * An access token for Google Drive. `interactive` may show Google's sign-in window
 * (only from a click); otherwise a silent attempt, which fails with CLOUD_NEEDS_SIGNIN.
 */
export async function googleToken({ interactive = false, refresh = false, loginHint = '' } = {}) {
  if (!refresh) {
    /** @type {{ token?: string, exp?: number } | undefined} */
    const c = (await chrome.storage.session.get(TOKEN_KEY))[TOKEN_KEY];
    if (c?.token && c.exp - Date.now() > 60 * 1000) return c.token;
  }
  if (!GOOGLE_CLIENT_ID) throw cloudError('CLOUD_NOT_CONFIGURED');
  if (!chrome.identity?.launchWebAuthFlow) throw cloudError('CLOUD_UNSUPPORTED');
  const state = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID,
    response_type: 'token',
    redirect_uri: redirectUrl(),
    scope: GOOGLE_SCOPES.join(' '),
    state,
    prompt: interactive ? 'select_account' : 'none',
    ...(loginHint ? { login_hint: loginHint } : {}),
  }).toString();
  let result;
  try {
    result = await chrome.identity.launchWebAuthFlow({ url: url.toString(), interactive });
  } catch {
    throw cloudError(interactive ? 'CLOUD_SIGNIN_CANCELLED' : 'CLOUD_NEEDS_SIGNIN');
  }
  const p = new URLSearchParams(new URL(result).hash.slice(1));
  if (p.get('state') !== state) throw cloudError('CLOUD_SIGNIN_FAILED');
  if (p.get('error')) throw cloudError(interactive ? 'CLOUD_SIGNIN_FAILED' : 'CLOUD_NEEDS_SIGNIN');
  const token = p.get('access_token');
  const granted = (p.get('scope') || '').split(' ');
  if (!token) throw cloudError('CLOUD_SIGNIN_FAILED');
  if (!GOOGLE_SCOPES.every((s) => granted.includes(s))) throw cloudError('CLOUD_SCOPE_MISSING');
  const exp = Date.now() + (Number(p.get('expires_in')) || 3600) * 1000;
  await chrome.storage.session.set({ [TOKEN_KEY]: { token, exp } });
  return token;
}

/** Sign out: revoke the token at Google and forget it here. */
export async function googleSignOut() {
  /** @type {{ token?: string } | undefined} */
  const c = (await chrome.storage.session.get(TOKEN_KEY))[TOKEN_KEY];
  await chrome.storage.session.remove(TOKEN_KEY);
  if (c?.token) {
    await fetch('https://oauth2.googleapis.com/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: c.token }),
    }).catch(() => {});
  }
}
