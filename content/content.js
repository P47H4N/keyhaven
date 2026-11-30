// SecureVault content script (HTTPS pages and their HTTPS frames). Needs content/guard.js loaded first.
// In an iframe it only shows the fill list (logins for the frame's own site, cards, addresses);
// save offers, lookalike warnings and keyboard/menu actions stay with the top page.
// - Shows a small list under login, 2FA, card and address fields; filling happens only when the user clicks.
// - Suggests a strong password on sign-up forms.
// - Offers to save a password after a login/sign-up form is submitted.
// - Warns when a login page looks like a lookalike of a site the user has a password for.
// It never stores passwords: it asks the service worker for one entry at the moment of filling,
// and the service worker only answers for entries whose site matches this page.
(() => {
  if (window.__secureVaultLoaded) return;
  window.__secureVaultLoaded = true;
  if (location.protocol !== 'https:') return;
  const inFrame = window.top !== window;

  // ---------- language ----------

  let lang = 'bn';
  const EN = {
    'বন্ধ করুন': 'Close',
    'Vault লক আছে। Toolbar-এ SecureVault আইকন চেপে unlock করুন, তারপর এখানে আবার ক্লিক করুন।': 'The vault is locked. Click the SecureVault icon in the toolbar to unlock, then click here again.',
    '(ইউজারনেম নেই)': '(no username)',
    'শক্ত পাসওয়ার্ড বানান': 'Suggest a strong password',
    'নতুন, এলোমেলো, ২০ অক্ষরের': 'New, random, 20 characters',
    'পাসওয়ার্ড বসানো হয়েছে। সাইন-আপ শেষ হলে SecureVault সেভ করার প্রস্তাব দেবে।': 'Password filled. SecureVault will offer to save it when you finish signing up.',
    '2FA কোড': '2FA code',
    'আপডেট হয়েছে ✓': 'Updated ✓',
    'সেভ হয়েছে ✓': 'Saved ✓',
    'এই অ্যাকাউন্টের': 'this account’s',
    'দরকার নেই': 'No thanks',
    'ঠিক আছে': 'OK',
    'আপডেট করুন': 'Update',
    'সেভ করুন': 'Save',
    'এখন না': 'Not now',
    'সাবধান — নকল সাইট হতে পারে': 'Careful — this may be a fake site',
    'বুঝেছি, এখানে কিছু দেব না': 'Got it, I won’t enter anything',
    'এই সাইট ঠিক আছে': 'This site is fine',
    'এই ঘরটা লুকানো বা অন্য কিছুর নিচে ঢাকা, তাই SecureVault এখানে কিছু বসায়নি।': 'This field is hidden or covered by something else, so SecureVault did not fill it.',
    'Passkey': 'Passkey',
    'Passkey দিয়ে সাইন-ইন হচ্ছে…': 'Signing in with your passkey…',
    'Passkey ব্যবহার করা যায়নি। পেজটা আবার লোড করে চেষ্টা করুন।': 'The passkey could not be used. Reload the page and try again.',
    'এই ফর্মটা অন্য সাইটের ফ্রেমে, আর সেটা পুরোপুরি দেখা যাচ্ছে কিনা বোঝা যায়নি — তাই SecureVault এখানে কিছু বসায়নি।': 'This form is in a frame, and SecureVault could not confirm the frame is fully visible — so it did not fill it.',
  };
  const T = (s) => (lang === 'en' ? EN[s] ?? s : s);
  const setLang = (l) => { if (l === 'en' || l === 'bn') lang = l; };

  // ---------- messaging ----------

  function send(type, payload = {}) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ type, ...payload }, (res) => {
          void chrome.runtime.lastError;
          if (res?.lang) setLang(res.lang);
          resolve(res || { ok: false });
        });
      } catch {
        resolve({ ok: false }); // extension was reloaded; this old script is orphaned
      }
    });
  }

  // ---------- field detection ----------

  // content/guard.js (loaded first) checks the whole parent chain and overlays (clickjacking).
  const guard = globalThis.__svGuard;
  function isVisible(el) {
    if (guard) return guard.isReallyVisible(el);
    if (!el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0';
  }

  const isPassword = (el) => el instanceof HTMLInputElement && el.type === 'password';
  const isTextish = (el) => el instanceof HTMLInputElement && ['text', 'email', 'tel', 'number'].includes(el.type);
  const isEditable = (el) => (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement)
    && !el.disabled && !el.readOnly;
  const hintOf = (el) => `${el.autocomplete || ''} ${el.name || ''} ${el.id || ''} ${el.getAttribute('placeholder') || ''} ${el.getAttribute('aria-label') || ''}`.toLowerCase();

  function passwordFields(scope = document) {
    return [...scope.querySelectorAll('input[type="password"]')].filter((el) => !el.disabled && isVisible(el));
  }

  function looksLikeUsername(el) {
    if (!isTextish(el)) return false;
    return /user|email|login|mail|account|phone|identifier/.test(`${hintOf(el)} ${el.type}`);
  }

  /** The visible text/email input that comes last before `pw` in its form (or the page). */
  function usernameFor(pw) {
    const scope = pw.form || document;
    let candidate = null;
    for (const el of scope.querySelectorAll('input')) {
      if (el === pw) break;
      if (isTextish(el) && !el.disabled && !el.readOnly && isVisible(el)) candidate = el;
    }
    return candidate;
  }

  const OTP_RE = /one-time-code|\botp\b|totp|2fa|mfa|two.?factor|verification.?code|auth.?code|security.?code|passcode|token/;
  const CARD_RE = /cc-|card.?number|cardnumber|card.?holder|name.?on.?card|cvv|cvc|csc|security.?code|expir|exp.?(month|year|date)/;
  const IDENTITY_AC = /^(name|given-name|family-name|additional-name|email|tel|tel-national|organization|street-address|address-line[123]|address-level[12]|postal-code|country|country-name)$/;

  function cardRole(el) {
    const ac = (el.autocomplete || '').toLowerCase();
    if (ac.startsWith('cc-')) return ac;
    const h = hintOf(el);
    if (/cvv|cvc|csc|security.?code/.test(h)) return 'cc-csc';
    if (/card.?number|cardnumber|ccnum|cc.?number/.test(h)) return 'cc-number';
    if (/name.?on.?card|card.?holder|cc.?name/.test(h)) return 'cc-name';
    if (/exp.*(month|mm\b)|cc.?month/.test(h)) return 'cc-exp-month';
    if (/exp.*(year|yy)|cc.?year/.test(h)) return 'cc-exp-year';
    if (/expir|exp.?date|mm.?\/.?yy/.test(h)) return 'cc-exp';
    return null;
  }

  function identityRole(el) {
    const ac = (el.autocomplete || '').toLowerCase().replace(/^(shipping|billing)\s+/, '');
    if (IDENTITY_AC.test(ac)) return ac;
    const h = hintOf(el);
    if (el.type === 'email' || /e-?mail/.test(h)) return 'email';
    if (el.type === 'tel' || /phone|mobile|\btel\b/.test(h)) return 'tel';
    if (/first.?name|given/.test(h)) return 'given-name';
    if (/last.?name|surname|family/.test(h)) return 'family-name';
    if (/full.?name|^\s*name\b|your.?name/.test(h)) return 'name';
    if (/company|organi[sz]ation/.test(h)) return 'organization';
    if (/address.?(line)?.?2|apartment|suite|apt/.test(h)) return 'address-line2';
    if (/street|address/.test(h)) return 'address-line1';
    if (/city|town/.test(h)) return 'address-level2';
    if (/state|province|region|division/.test(h)) return 'address-level1';
    if (/zip|postal|post.?code/.test(h)) return 'postal-code';
    if (/country/.test(h)) return 'country';
    return null;
  }

  const fieldsIn = (scope) => [...scope.querySelectorAll('input, select')].filter((el) => isEditable(el) && isVisible(el));

  function isSignup(pw) {
    if ((pw.autocomplete || '').toLowerCase() === 'new-password') return true;
    const scope = pw.form || document;
    if (passwordFields(scope).length >= 2) return true;
    return /sign.?up|register|create.?account|join|নিবন্ধন/.test(`${hintOf(pw)} ${scope.id || ''} ${scope.getAttribute?.('action') || ''}`.toLowerCase());
  }

  /** What kind of list belongs next to `el`? */
  function anchorKind(el) {
    if (!(el instanceof HTMLInputElement) || el.disabled || el.readOnly) return null;
    if (isPassword(el)) return isSignup(el) ? 'newpw' : 'password';
    const h = hintOf(el);
    if (cardRole(el) && CARD_RE.test(`${h} ${el.autocomplete}`) && (/^cc-/.test(el.autocomplete) || /card|cvv|cvc|csc|expir/.test(h))) return 'card';
    if (isTextish(el) && OTP_RE.test(h) && !/user|email|login/.test(h)) return 'otp';
    if (!isTextish(el)) return null;
    const scope = el.form || document;
    const pw = passwordFields(scope)[0];
    if (pw && usernameFor(pw) === el) return isSignup(pw) ? null : 'username';
    if (!pw && looksLikeUsername(el) && !(el.form && fieldsIn(el.form).filter(identityRole).length >= 3)) return 'username-only';
    // An address / contact form: at least three such fields together.
    if (!pw && identityRole(el) && fieldsIn(el.form || document).filter((f) => identityRole(f)).length >= 3) return 'identity';
    return null;
  }

  function setValue(el, value) {
    if (el instanceof HTMLSelectElement) {
      const v = String(value).toLowerCase();
      const opt = [...el.options].find((o) => o.value.toLowerCase() === v || o.textContent.trim().toLowerCase() === v)
        || [...el.options].find((o) => Number(o.value) && Number(o.value) === Number(value))
        || [...el.options].find((o) => v.length >= 2 && o.textContent.trim().toLowerCase().startsWith(v));
      if (!opt) return;
      el.value = opt.value;
    } else {
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
      el.focus();
      setter.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function fillNear(anchorEl, username, password) {
    const pw = anchorEl && isPassword(anchorEl) ? anchorEl : passwordFields(anchorEl?.form || document)[0] || null;

    if (pw) {
      const u = usernameFor(pw);
      if (u && username) setValue(u, username);
      setValue(pw, password);
      return true;
    }
    const u = anchorEl && isTextish(anchorEl) ? anchorEl : [...document.querySelectorAll('input')].find((el) => looksLikeUsername(el) && isVisible(el));
    if (u && username) { setValue(u, username); return true; }
    return false;
  }

  /** Put a new password into every new-password field of the form (password + confirm). */
  function fillNewPassword(anchorEl, password) {
    const scope = anchorEl?.form || document;
    const fields = passwordFields(scope).filter((f) => (f.autocomplete || '').toLowerCase() !== 'current-password');
    const targets = fields.length ? fields : anchorEl && isPassword(anchorEl) ? [anchorEl] : [];
    targets.forEach((f) => setValue(f, password));
    return targets.length > 0;
  }

  function fillCard(anchorEl, c) {
    const scope = anchorEl?.form || document;
    const yy = String(c.expYear || '').slice(-2);
    const mm = String(c.expMonth || '').padStart(2, '0');
    for (const el of fieldsIn(scope)) {
      const role = cardRole(el);
      if (role === 'cc-number') setValue(el, c.number);
      else if (role === 'cc-name' || role === 'cc-given-name') setValue(el, c.cardholder);
      else if (role === 'cc-csc') setValue(el, c.cvv);
      else if (role === 'cc-exp-month') setValue(el, el instanceof HTMLSelectElement ? Number(mm) || mm : mm);
      else if (role === 'cc-exp-year') {
        const max = Number(el.maxLength);
        setValue(el, el instanceof HTMLSelectElement ? c.expYear : max === 2 ? yy : String(c.expYear));
      } else if (role === 'cc-exp') setValue(el, Number(el.maxLength) >= 7 ? `${mm}/${c.expYear}` : `${mm}/${yy}`);
    }
  }

  function fillIdentity(anchorEl, p) {
    const scope = anchorEl?.form || document;
    const parts = String(p.fullName || '').trim().split(/\s+/);
    const given = parts.length > 1 ? parts.slice(0, -1).join(' ') : parts[0] || '';
    const family = parts.length > 1 ? parts[parts.length - 1] : '';
    const value = {
      name: p.fullName, 'given-name': given, 'family-name': family, email: p.email, tel: p.phone, 'tel-national': p.phone,
      organization: p.company, 'street-address': [p.address1, p.address2].filter(Boolean).join(', '),
      'address-line1': p.address1, 'address-line2': p.address2, 'address-level2': p.city, 'address-level1': p.state,
      'postal-code': p.postcode, country: p.country, 'country-name': p.country,
    };
    for (const el of fieldsIn(scope)) {
      const role = identityRole(el);
      if (role && value[role]) setValue(el, value[role]);
    }
  }

  // ---------- UI in a closed shadow root (the page cannot read or restyle it) ----------

  const STYLE = `
    :host { all: initial; }
    * { box-sizing: border-box; font: 13px/1.4 "Segoe UI","Nirmala UI","Noto Sans Bengali",system-ui,sans-serif; }
    .box { position: fixed; z-index: 2147483647; background: #fff; color: #1c2033; border: 1px solid #d6dae8;
           border-radius: 10px; box-shadow: 0 8px 28px rgba(20,24,40,.18); overflow: hidden; }
    .head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 7px 10px;
            background: #e8eeff; color: #2f5bea; font-weight: 700; }
    .head.warn { background: #fff1d6; color: #8a4b00; }
    .x { border: 0; background: none; color: #646b85; cursor: pointer; font-size: 16px; line-height: 1; padding: 0 2px; }
    .item { display: block; width: 100%; text-align: left; border: 0; border-top: 1px solid #eef0f6; background: #fff;
            padding: 8px 10px; cursor: pointer; color: inherit; }
    .item:hover, .item:focus-visible { background: #f2f5ff; outline: none; }
    .item.gen .user { color: #2f5bea; }
    .user { font-weight: 600; }
    .title { color: #646b85; font-size: 12px; }
    .msg { padding: 9px 10px; }
    /* A message-only list (nothing to pick) must not block the field under it: clicks go through. */
    .box.passthrough { pointer-events: none; }
    .box.passthrough .x { pointer-events: auto; }
    .msg b { font-weight: 700; }
    .row { display: flex; gap: 6px; padding: 0 10px 10px; flex-wrap: wrap; }
    .btn { border: 1px solid #d6dae8; background: #fff; color: #1c2033; border-radius: 7px; padding: 6px 12px; cursor: pointer; font-weight: 600; }
    .btn.primary { background: #2f5bea; border-color: #2f5bea; color: #fff; }
    @media (prefers-color-scheme: dark) {
      .box { background: #1c1f2b; color: #e8eaf3; border-color: #2d3142; }
      .head { background: #232a45; color: #8ea6ff; }
      .head.warn { background: #3a2a10; color: #f2b85a; }
      .item { background: #1c1f2b; border-top-color: #2d3142; }
      .item:hover, .item:focus-visible { background: #262b3d; }
      .item.gen .user { color: #8ea6ff; }
      .title, .x { color: #9aa0b8; }
      .btn { background: #1c1f2b; color: #e8eaf3; border-color: #2d3142; }
    }`;

  let root = null;
  let host = null;
  function shadow() {
    if (root) return root;
    host = document.createElement('securevault-ui');
    // !important so a page stylesheet can't make our UI transparent or move it under something.
    for (const [k, v] of [['all', 'initial'], ['position', 'fixed'], ['top', '0'], ['left', '0'], ['width', '0'], ['height', '0'],
      ['z-index', '2147483647'], ['opacity', '1'], ['visibility', 'visible'], ['display', 'block'], ['filter', 'none'],
      ['clip-path', 'none'], ['transform', 'none'], ['pointer-events', 'auto']]) host.style.setProperty(k, v, 'important');
    root = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = STYLE;
    root.append(style);
    document.documentElement.append(host);
    return root;
  }

  function el(tag, props = {}, ...children) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v);
    }
    for (const c of children) if (c != null) e.append(c instanceof Node ? c : document.createTextNode(String(c)));
    return e;
  }

  function header(text, onClose, cls = 'head') {
    return el('div', { class: cls }, text,
      el('button', { class: 'x', title: T('বন্ধ করুন'), 'aria-label': T('বন্ধ করুন'), onmousedown: (e) => e.preventDefault(), onclick: onClose }, '×'));
  }

  // A click on our UI only counts if it was a real click, on our UI, while it was fully visible
  // and had been on screen long enough to be seen (no swap-under-the-cursor tricks).
  let shownAt = 0;
  const genuine = (e) => !guard || !host || guard.genuineClick(e, host, shownAt);
  const guarded = (fn) => (e) => { if (genuine(e)) fn(e); };

  // ---------- dropdown under a field (F8) ----------

  let dropdown = null;
  let anchor = null;
  let dismissedHere = false;
  let lockedHintShown = false;

  function closeDropdown() {
    dropdown?.remove();
    dropdown = null;
    anchor = null;
  }

  function placeDropdown() {
    if (!dropdown || !anchor) return;
    if (!isVisible(anchor)) return closeDropdown();
    const r = anchor.getBoundingClientRect();
    const width = Math.max(Math.min(r.width, 340), 240);
    let left = Math.min(r.left, window.innerWidth - width - 8);
    left = Math.max(left, 8);
    dropdown.style.left = `${left}px`;
    dropdown.style.width = `${width}px`;
    const below = r.bottom + 4;
    const h = dropdown.offsetHeight;
    dropdown.style.top = `${below + h > window.innerHeight && r.top - h - 4 > 0 ? r.top - h - 4 : below}px`;
  }

  const QUERY_KIND = { password: 'login', username: 'login', 'username-only': 'login', newpw: 'login', otp: 'otp', card: 'card', identity: 'identity' };

  function itemButton(label, sub, onclick, cls = 'item') {
    return el('button', { class: cls, onmousedown: (e) => e.preventDefault(), onclick: guarded(onclick) },
      el('div', { class: 'user' }, label), el('div', { class: 'title' }, sub));
  }

  async function openDropdownFor(field, kind, { force = false } = {}) {
    if (dismissedHere && !force) return;
    const res = await send('cs:query', { kind: QUERY_KIND[kind] });
    if (!res.ok || !res.hasVault || (!force && document.activeElement !== field)) return;
    closeDropdown();
    const body = [];
    if (kind === 'newpw' && res.signupSuggest) {
      body.push(itemButton(`🔑 ${T('শক্ত পাসওয়ার্ড বানান')}`, T('নতুন, এলোমেলো, ২০ অক্ষরের'), () => suggest(field), 'item gen'));
    }
    if (!res.unlocked) {
      if (!body.length && (lockedHintShown || kind === 'identity' || kind === 'card')) return;
      if (!lockedHintShown) {
        lockedHintShown = true;
        body.push(el('div', { class: 'msg' }, T('Vault লক আছে। Toolbar-এ SecureVault আইকন চেপে unlock করুন, তারপর এখানে আবার ক্লিক করুন।')));
      }
    } else {
      // The site is waiting for a passkey sign-in (conditional mediation): offer them first.
      if (['password', 'username', 'username-only'].includes(kind) && res.passkeys?.length) {
        body.push(...res.passkeys.map((p) => itemButton(`🔑 ${T('Passkey')} · ${p.label || p.title}`, p.title || location.hostname, () => pick(p.id, 'passkey'))));
      }
      body.push(...res.matches.map((m) => itemButton(
        kind === 'otp' ? `${T('2FA কোড')} · ${m.label || m.title}` : m.label || (kind === 'card' || kind === 'identity' ? m.title : T('(ইউজারনেম নেই)')),
        kind === 'card' || kind === 'identity' ? m.title === m.label ? '' : m.title : m.title || location.hostname,
        () => pick(m.id, kind),
      )));
    }
    if (!body.length) return;
    anchor = field;
    const pickable = body.some((n) => n.tagName === 'BUTTON');
    dropdown = el('div', { class: pickable ? 'box' : 'box passthrough', role: pickable ? 'listbox' : 'status' },
      // In a frame, say whose form this is: the frame's site is what gets the data.
      header(inFrame ? `SecureVault · ${location.hostname}` : 'SecureVault', () => { dismissedHere = true; closeDropdown(); }), ...body);
    shadow().append(dropdown);
    shownAt = performance.now();
    placeDropdown();
  }

  async function pick(id, kind) {
    const target = anchor;
    closeDropdown();
    // The field must still be visible and uncovered at the moment of filling.
    if (target && guard && !guard.canFillAnchor(target)) {
      toast(T('এই ঘরটা লুকানো বা অন্য কিছুর নিচে ঢাকা, তাই SecureVault এখানে কিছু বসায়নি।'), 4500);
      return;
    }
    // In a frame the page around it could hide or cover the whole frame: ask the browser.
    if (inFrame && (!target || !guard || !(await guard.frameVisible(target)))) {
      toast(T('এই ফর্মটা অন্য সাইটের ফ্রেমে, আর সেটা পুরোপুরি দেখা যাচ্ছে কিনা বোঝা যায়নি — তাই SecureVault এখানে কিছু বসায়নি।'), 5000);
      return;
    }
    if (kind === 'passkey') {
      const res = await send('cs:passkeyUse', { credentialId: id });
      toast(T(res.ok ? 'Passkey দিয়ে সাইন-ইন হচ্ছে…' : 'Passkey ব্যবহার করা যায়নি। পেজটা আবার লোড করে চেষ্টা করুন।'), 3500);
    } else if (kind === 'otp') {
      const res = await send('cs:fillTotp', { id });
      if (res.ok && target) setValue(target, res.code);
    } else if (kind === 'card') {
      const res = await send('cs:fillCard', { id });
      if (res.ok) fillCard(target, res.card);
    } else if (kind === 'identity') {
      const res = await send('cs:fillIdentity', { id });
      if (res.ok) fillIdentity(target, res.identity);
    } else {
      const res = await send('cs:fill', { id });
      if (res.ok) fillNear(target, res.username, res.password);
    }
  }

  /** The field's own password rules, sent with a generate request (see lib/pwrules.js). */
  const rulesOf = (field) => ({
    rules: field?.getAttribute?.('passwordrules') || '',
    minLength: field?.minLength > 0 ? field.minLength : 0,
    maxLength: field?.maxLength > 0 ? field.maxLength : 0,
  });

  async function suggest(field) {
    closeDropdown();
    const res = await send('cs:generate', rulesOf(field));
    if (res.ok && fillNewPassword(field, res.password)) toast(T('পাসওয়ার্ড বসানো হয়েছে। সাইন-আপ শেষ হলে SecureVault সেভ করার প্রস্তাব দেবে।'), 4500);
  }

  document.addEventListener('focusin', (e) => {
    const field = e.composedPath()[0];
    if (field === anchor) return;
    const kind = anchorKind(field);
    if (kind) {
      openDropdownFor(field, kind);
      if (kind === 'password' || kind === 'username' || kind === 'username-only') checkPhish();
    } else closeDropdown();
  }, true);

  document.addEventListener('mousedown', (e) => {
    if (!dropdown) return;
    const path = e.composedPath();
    if (!path.includes(anchor) && !path.some((n) => n?.tagName === 'SECUREVAULT-UI')) closeDropdown();
  }, true);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && dropdown) closeDropdown();
  }, true);

  window.addEventListener('scroll', placeDropdown, true);
  window.addEventListener('resize', placeDropdown);

  // Right-click target, for the context-menu items.
  let menuTarget = null;
  document.addEventListener('contextmenu', (e) => { menuTarget = e.composedPath()[0]; }, true);
  const targetField = () => {
    const t = menuTarget?.isConnected ? menuTarget : document.activeElement;
    return t && isEditable(t) ? t : null;
  };

  // Messages from the service worker (popup "বসান", keyboard shortcut, right-click menu).
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id) return;
    const sameSite = !msg.site || location.hostname.replace(/^www\./, '') === msg.site;
    if (msg?.type === 'sv:fill') {
      if (!sameSite) { sendResponse({ ok: false }); return; }
      const active = document.activeElement;
      sendResponse({ ok: fillNear(anchorKind(active) ? active : null, msg.username, msg.password) });
    } else if (msg?.type === 'sv:insert') {
      const t = targetField();
      if (sameSite && t) setValue(t, msg.value);
      sendResponse({ ok: !!t });
    } else if (msg?.type === 'sv:generate') {
      const t = targetField();
      const field = t && isPassword(t) ? t : passwordFields().find((f) => (f.autocomplete || '').toLowerCase() !== 'current-password');
      const r = rulesOf(field);
      // The field has its own rules: ask for a password that keeps them.
      (r.rules || r.maxLength || r.minLength ? send('cs:generate', r) : Promise.resolve({ ok: true, password: msg.password })).then((res) => {
        const pw = res.ok ? res.password : msg.password;
        const ok = t && isPassword(t) ? fillNewPassword(t, pw) : t ? (setValue(t, pw), true) : fillNewPassword(null, pw);
        if (ok) toast(T('পাসওয়ার্ড বসানো হয়েছে। সাইন-আপ শেষ হলে SecureVault সেভ করার প্রস্তাব দেবে।'), 4500);
        sendResponse({ ok });
      });
      return true;
    } else if (msg?.type === 'sv:showList') {
      const active = document.activeElement;
      const field = (active && anchorKind(active) && active) || passwordFields()[0]
        || [...document.querySelectorAll('input')].find((f) => looksLikeUsername(f) && isVisible(f));
      if (field) openDropdownFor(field, msg.kind === 'otp' ? 'otp' : anchorKind(field) || 'password', { force: true });
      sendResponse({ ok: !!field });
    } else if (msg?.type === 'sv:toast') {
      toast(msg.text, 3500);
      sendResponse({ ok: true });
    }
  });

  // ---------- lookalike-site warning ----------

  let phishChecked = false;
  async function checkPhish() {
    if (inFrame) return;
    if (phishChecked) return;
    phishChecked = true;
    const res = await send('cs:phishCheck');
    if (!res.ok || !res.warn) return;
    const saved = res.warn.saved;
    const msg = lang === 'en'
      ? [el('b', {}, location.hostname), ' looks like ', el('b', {}, saved), ', where you have a saved password — but it is a different site. Check the address carefully before typing a password.']
      : [el('b', {}, location.hostname), ' দেখতে ', el('b', {}, saved), '-এর মতো (যেখানে আপনার পাসওয়ার্ড সেভ করা আছে), কিন্তু এটা আলাদা সাইট। পাসওয়ার্ড দেওয়ার আগে ঠিকানাটা ভালো করে দেখে নিন।'];
    const bar = el('div', { class: 'box', role: 'alertdialog', 'aria-label': 'SecureVault', style: 'top:12px;right:12px;width:340px;' },
      header(`⚠ ${T('সাবধান — নকল সাইট হতে পারে')}`, () => bar.remove(), 'head warn'),
      el('div', { class: 'msg' }, ...msg),
      el('div', { class: 'row' },
        el('button', { class: 'btn primary', onclick: () => bar.remove() }, T('বুঝেছি, এখানে কিছু দেব না')),
        el('button', { class: 'btn', onclick: guarded(() => { send('cs:phishIgnore'); bar.remove(); }) }, T('এই সাইট ঠিক আছে'))));
    shadow().append(bar);
    shownAt = performance.now();
  }

  // ---------- save offer (F9) ----------

  let lastOfferAt = 0;
  let saveBar = null;

  /**
   * A change-password form: the current password plus a new one (and usually a confirm box).
   * Returns { current, next } field values, or null for a login / sign-up form.
   */
  function passwordChange(scope) {
    const filled = passwordFields(scope).filter((p) => p.value);
    if (filled.length < 2) return null;
    const ac = (f) => (f.autocomplete || '').toLowerCase();
    const cur = filled.find((f) => ac(f) === 'current-password');
    const fresh = filled.find((f) => ac(f) === 'new-password');
    if (cur && fresh && cur.value !== fresh.value) return { current: cur.value, next: fresh.value };
    if (cur || fresh) {
      const other = filled.find((f) => f !== (cur || fresh) && f.value !== (cur || fresh).value);
      if (!other) return null;
      return cur ? { current: cur.value, next: other.value } : { current: other.value, next: fresh.value };
    }
    // No hints: old, new, confirm — the last two the same and different from the first.
    if (filled.length === 3 && filled[1].value === filled[2].value && filled[0].value !== filled[1].value) {
      return { current: filled[0].value, next: filled[1].value };
    }
    if (filled.length === 2 && filled[0].value !== filled[1].value && /change|update|new.?pass|reset|বদল/i.test(`${scope.id || ''} ${scope.getAttribute?.('action') || ''} ${location.pathname}`)) {
      return { current: filled[0].value, next: filled[1].value };
    }
    return null;
  }

  function capture(scope) {
    if (inFrame) return; // save offers come from the top page only
    const pw = passwordFields(scope).find((p) => p.value);
    if (!pw) return;
    if (Date.now() - lastOfferAt < 1000) return;
    lastOfferAt = Date.now();
    const username = usernameFor(pw)?.value || '';
    const change = passwordChange(scope);
    const offer = change ? { username, password: change.next, oldPassword: change.current } : { username, password: pw.value };
    send('cs:offer', offer).then((res) => {
      if (res.ok && res.show) showSaveBar(res);
    });
  }

  const SUBMIT_WORDS = /log\s?in|sign\s?in|sign\s?up|register|create|continue|next|submit|save|লগইন|প্রবেশ|নিবন্ধন|চালিয়ে/i;

  document.addEventListener('submit', (e) => capture(e.target), true);

  document.addEventListener('click', (e) => {
    const btn = e.target instanceof Element ? e.target.closest('button, input[type="submit"], input[type="button"], [role="button"]') : null;
    if (!btn) return;
    const isSubmit = (btn instanceof HTMLButtonElement && btn.type === 'submit' && btn.form)
      || (btn instanceof HTMLInputElement && btn.type === 'submit');
    const label = `${btn.textContent || ''} ${btn.value || ''} ${btn.getAttribute('aria-label') || ''}`;
    if (isSubmit || SUBMIT_WORDS.test(label)) capture(btn.form || btn.closest('form') || document);
  }, true);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target instanceof HTMLInputElement && (isPassword(e.target) || isTextish(e.target))) {
      capture(e.target.form || document);
    }
  }, true);

  function closeSaveBar() {
    saveBar?.remove();
    saveBar = null;
  }

  function showSaveBar(info) {
    closeSaveBar();
    const en = lang === 'en';
    const who = info.username ? `“${info.username}”` : T('এই অ্যাকাউন্টের');
    let msg;
    let actions;
    if (info.locked) {
      msg = en
        ? `To save ${who} password in SecureVault, click the SecureVault icon in the toolbar and unlock — the save button is there.`
        : `${who} পাসওয়ার্ড SecureVault-এ সেভ করতে চাইলে toolbar-এ SecureVault আইকন চেপে unlock করুন — সেখানেই সেভ করার বাটন পাবেন।`;
      actions = [el('button', { class: 'btn', onclick: () => { send('cs:dismiss'); closeSaveBar(); } }, T('দরকার নেই')),
        el('button', { class: 'btn primary', onclick: closeSaveBar }, T('ঠিক আছে'))];
    } else {
      if (en) {
        msg = info.mode === 'update'
          ? `The password for ${who} on ${info.site} changed. Update it in SecureVault?`
          : `Save the password for ${who} on ${info.site} in SecureVault?`;
      } else {
        msg = info.mode === 'update'
          ? `${info.site}-এ ${who} পাসওয়ার্ড বদলেছে। SecureVault-এ আপডেট করবেন?`
          : `${info.site}-এর ${who} পাসওয়ার্ড SecureVault-এ সেভ করবেন?`;
      }
      actions = [
        el('button', { class: 'btn primary', onclick: guarded(async () => {
          const res = await send('cs:save');
          closeSaveBar();
          if (res.ok) toast(T(res.updated ? 'আপডেট হয়েছে ✓' : 'সেভ হয়েছে ✓'));
        }) }, T(info.mode === 'update' ? 'আপডেট করুন' : 'সেভ করুন')),
        el('button', { class: 'btn', onclick: () => { send('cs:dismiss'); closeSaveBar(); } }, T('এখন না')),
      ];
    }
    saveBar = el('div', { class: 'box', role: 'dialog', 'aria-label': 'SecureVault', style: 'top:12px;right:12px;width:320px;' },
      header('SecureVault', () => { send('cs:dismiss'); closeSaveBar(); }),
      el('div', { class: 'msg' }, msg), el('div', { class: 'row' }, ...actions));
    shadow().append(saveBar);
    shownAt = performance.now();
  }

  function toast(text, ms = 2000) {
    const t = el('div', { class: 'box', style: 'top:12px;right:12px;max-width:340px;' }, el('div', { class: 'msg' }, text));
    shadow().append(t);
    setTimeout(() => t.remove(), ms);
  }

  // A login submitted on the previous page may still be waiting for an answer.
  if (!inFrame) send('cs:pending').then((res) => {
    if (res.ok && res.show) showSaveBar(res);
  });

  // A login form already on the page: check for a lookalike site once it has settled.
  if (!inFrame) setTimeout(() => { if (passwordFields().length) checkPhish(); }, 1200);
})();
