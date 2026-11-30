// The Authenticator: a list of 2FA accounts with live codes, like a phone authenticator app.
// Shared by the popup and the vault page. Codes are computed by the service worker; this page
// never holds a secret except right after the master password is entered for an export.

import { send, h, icon, iconButton, t, num, errorText, toast } from './ui.js';
import { parseOtpUri, buildOtpUri, encodeMigration, formatCode, normalizeOtp } from './otp.js';
import { qrEncode, qrDecode } from './qr.js';

const MAX_SIDE = 3000; // images larger than this are scaled down before looking for a QR code

function hue(text) {
  let n = 0;
  for (const ch of String(text)) n = (n * 31 + ch.codePointAt(0)) >>> 0;
  return n % 360;
}

function otpAvatar(a, size = 38) {
  const name = a.issuer || a.account || '?';
  return h('div', { class: 'avatar', 'aria-hidden': 'true', style: `--h:${hue(name)};width:${size}px;height:${size}px` },
    (name.trim()[0] || '?').toUpperCase());
}

// ---------- images and QR codes ----------

/** Blob / data URL → ImageData for the QR reader. */
export async function imageDataFrom(source) {
  const blob = typeof source === 'string' ? await (await fetch(source)).blob() : source;
  const bmp = await createImageBitmap(blob);
  const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * scale));
  const hgt = Math.max(1, Math.round(bmp.height * scale));
  const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, hgt) : Object.assign(document.createElement('canvas'), { width: w, height: hgt });
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = scale < 1;
  ctx.drawImage(bmp, 0, 0, w, hgt);
  bmp.close?.();
  return ctx.getImageData(0, 0, w, hgt);
}

/** Read a QR code from an image; null when none could be read. */
export async function readQr(source) {
  try {
    return qrDecode(await imageDataFrom(source));
  } catch {
    return null;
  }
}

/** A <canvas> showing a QR code (drawn, not loaded from anywhere). */
export function qrCanvas(text, px = 220) {
  const q = qrEncode(text);
  const n = q.size + 8;
  const scale = Math.max(2, Math.floor(px / n));
  const c = h('canvas', { width: n * scale, height: n * scale, class: 'qr-canvas', role: 'img', 'aria-label': t('QR কোড') });
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = '#000';
  for (let y = 0; y < q.size; y++) for (let x = 0; x < q.size; x++) if (q.get(x, y)) ctx.fillRect((x + 4) * scale, (y + 4) * scale, scale, scale);
  return c;
}

/** One frame of a screen, window or tab the user picks (vault page only). */
async function grabScreen() {
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
  try {
    const video = h('video', { muted: true, playsinline: true });
    video.srcObject = stream;
    await video.play();
    await new Promise((r) => setTimeout(r, 350));
    const c = h('canvas', { width: video.videoWidth, height: video.videoHeight });
    c.getContext('2d').drawImage(video, 0, 0);
    return await new Promise((r) => c.toBlob(r, 'image/png'));
  } finally {
    stream.getTracks().forEach((tr) => tr.stop());
  }
}

function downloadText(text, name, type = 'text/plain') {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ---------- the component ----------

/**
 * Mount the authenticator into `root`.
 * opts: {
 *   compact      true in the popup (smaller layout)
 *   copyValue    (value, kind) → copies with the clipboard wipe and shows a toast
 *   scanTab      async () → image (data URL) of the current tab, or null when not available
 *   openFull     optional: open the vault page at the authenticator
 *   onLocked     called when the vault turned out to be locked
 *   onCount      called with the number of accounts after each load
 *   siteHint     the current tab's site (popup): a scanned account is offered there
 * }
 */
export function mountAuthenticator(root, opts = {}) {
  const S = {
    accounts: [],
    now: Date.now(),
    offset: 0,
    unmoved: 0,
    query: '',
    filter: 'all', // 'all' | 'fav'
    view: 'list',
    shown: new Map(), // HOTP codes generated in this view: id → code
    batches: new Map(), // Google export: batchId → Set of batch indexes seen
    timer: null,
    logins: null,
  };
  const wrap = h('div', { class: `otp-app${opts.compact ? ' compact' : ''}` });
  root.replaceChildren(wrap);
  // replaceChildren/append would print `false` for the `cond && node` parts left out
  const put = (...nodes) => wrap.replaceChildren(...nodes.filter((x) => x != null && x !== false && x !== ''));

  const fail = (e) => {
    if (e?.code === 'LOCKED') { stop(); opts.onLocked?.(); return; }
    toast(errorText(e), 'err', 3800);
  };
  const safe = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { fail(e); return undefined; } };

  function stop() {
    clearInterval(S.timer);
    S.timer = null;
  }

  async function load({ refresh = false } = {}) {
    const r = await send('otp:list', { refresh });
    S.accounts = r.accounts;
    S.now = r.now;
    S.offset = r.offset || 0;
    S.unmoved = r.unmoved || 0;
    opts.onCount?.(S.accounts.length);
  }

  // ----- list -----

  const nowSec = () => Math.floor((Date.now() + S.offset * 1000) / 1000);

  function listView() {
    S.view = 'list';
    const rows = h('div', { class: 'otp-list' });
    const search = h('input', {
      type: 'search', placeholder: t('2FA অ্যাকাউন্ট খুঁজুন'), 'aria-label': t('খুঁজুন'), value: S.query,
      oninput: (ev) => { S.query = ev.target.value; paintRows(); },
      onkeydown: (ev) => { if (ev.key === 'Enter') rows.querySelector('.otp-row')?.click(); },
    });

    const favCount = S.accounts.filter((a) => a.favorite).length;
    if (!favCount) S.filter = 'all';

    function paintRows() {
      const q = S.query.trim().toLowerCase();
      const list = S.accounts.filter((a) => (S.filter !== 'fav' || a.favorite)
        && (!q || [a.issuer, a.account, a.title, ...(a.tags || [])].some((v) => v?.toLowerCase().includes(q))));
      const nodes = list.map((a) => row(a, !q && S.filter === 'all'));
      if (!S.accounts.length) nodes.push(emptyState());
      else if (!list.length) nodes.push(h('div', { class: 'empty' }, icon('search', 28), h('p', {}, t('“{q}” পাওয়া যায়নি।', { q: S.query }))));
      rows.replaceChildren(...nodes);
      tick();
    }

    const chip = (key, label, n) => h('button', {
      type: 'button', class: `otp-chip${S.filter === key ? ' on' : ''}`, 'aria-pressed': String(S.filter === key),
      onclick: () => { S.filter = key; listView(); },
    }, label, h('span', { class: 'otp-chip-n' }, num(n)));
    const toolbar = !opts.compact && S.accounts.length > 0 && h('div', { class: 'otp-toolbar' },
      h('div', { class: 'otp-chips' },
        chip('all', t('সব'), S.accounts.length),
        favCount > 0 && chip('fav', t('প্রিয়'), favCount)),
      h('span', { class: 'otp-hint' }, t('কার্ডে ক্লিক করলে কোড কপি হয় · QR-এর ছবি Ctrl+V দিয়ে পেস্ট করা যায়')));

    const banner = S.unmoved > 0 && h('div', { class: 'otp-banner' },
      icon('code', 18),
      h('span', { class: 'grow' }, t('{n}টা লগইনে 2FA secret রাখা আছে। সেগুলো এখানেও দেখাবেন?', { n: S.unmoved })),
      h('button', { class: 'small-btn', onclick: safe(async () => {
        const r = await send('otp:fromLogins');
        toast(t('{n}টা অ্যাকাউন্ট যোগ হয়েছে', { n: r.added }));
        await load();
        listView();
      }) }, t('যোগ করুন')));

    const empty = !S.accounts.length;
    put(
      !(empty && !opts.compact) && h('div', { class: 'otp-head' },
        h('div', { class: 'otp-search' }, icon('search', 16), search),
        opts.compact
          ? iconButton('plus', t('অ্যাকাউন্ট যোগ করুন'), () => addView(), 'fill')
          : h('button', { type: 'button', class: 'primary otp-add', onclick: () => addView() }, icon('plus'), t('অ্যাকাউন্ট যোগ করুন')),
        iconButton('more', t('Import, export ও সেটিংস'), () => toolsView())),
      banner,
      toolbar,
      rows);
    paintRows();
    if (!empty && (!opts.compact || S.accounts.length > 3)) search.focus();
    start();
  }

  function emptyState() {
    if (!opts.compact) return emptyHero();
    return h('div', { class: 'empty otp-empty' },
      icon('shield', 34),
      h('h3', {}, t('এখনো কোনো 2FA অ্যাকাউন্ট নেই')),
      h('p', { class: 'muted' }, t('ওয়েবসাইটে 2FA চালু করার সময় যে QR কোড দেখায়, সেটা স্ক্যান করুন — বা Google Authenticator থেকে সব একসাথে নিয়ে আসুন।')),
      h('div', { class: 'otp-empty-actions' },
        opts.scanTab && h('button', { class: 'primary', onclick: () => scanTabNow() }, icon('scan'), t('এই পেজের QR স্ক্যান করুন')),
        h('button', { onclick: () => addView() }, icon('plus'), t('নিজে যোগ করুন')),
        h('button', { onclick: () => addView({ focusImport: true }) }, icon('upload'), t('Google Authenticator থেকে আনুন'))));
  }

  /** The vault page's first-run screen: every way in, plus a short how-to. */
  function emptyHero() {
    const fileIn = h('input', {
      type: 'file', accept: 'image/*,.json,.2fas,.txt,application/json,text/plain', multiple: true, hidden: true,
      onchange: (ev) => { scanImages([...ev.target.files], null); ev.target.value = ''; },
    });
    const tile = (iconName, title, sub, onclick, primary = false) => h('button', {
      type: 'button', class: `otp-tile${primary ? ' primary-tile' : ''}`, onclick,
    }, h('span', { class: 'otp-tile-icon' }, icon(iconName, 22)), h('span', { class: 'otp-tile-text' }, h('b', {}, title), h('small', {}, sub)));
    const canScreen = !!navigator.mediaDevices?.getDisplayMedia;
    const drop = h('div', {
      class: 'otp-drop otp-drop-lg', tabindex: 0, role: 'button',
      ondragover: (ev) => { ev.preventDefault(); drop.classList.add('over'); },
      ondragleave: () => drop.classList.remove('over'),
      ondrop: (ev) => { ev.preventDefault(); drop.classList.remove('over'); scanImages([...ev.dataTransfer.files], null); },
      onclick: () => fileIn.click(),
      onkeydown: (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); fileIn.click(); } },
    }, icon('upload', 20), h('span', {}, t('QR-এর ছবি এখানে টেনে আনুন, বা Ctrl+V চাপুন')), fileIn);
    const step = (n, text) => h('li', {}, h('span', { class: 'otp-step-no' }, num(n)), h('span', {}, text));
    return h('div', { class: 'otp-hero' },
      h('div', { class: 'otp-hero-top' },
        h('div', { class: 'otp-hero-badge' }, icon('shield', 30)),
        h('div', {},
          h('h2', {}, t('আপনার প্রথম 2FA অ্যাকাউন্ট যোগ করুন')),
          h('p', { class: 'muted' }, t('ওয়েবসাইটে 2FA চালু করার সময় যে QR কোড দেখায়, সেটা স্ক্যান করুন — বা Google Authenticator থেকে সব একসাথে নিয়ে আসুন।')))),
      h('div', { class: 'otp-tiles' },
        canScreen && tile('scan', t('স্ক্রিন থেকে QR স্ক্যান করুন'), t('অন্য ট্যাব বা উইন্ডোতে খোলা QR কোড পড়ুন'), () => scanScreen(null), true),
        tile('qr', t('QR-এর ছবি দিন'), t('স্ক্রিনশট বা ছবি থেকে QR কোড পড়ুন'), () => fileIn.click(), !canScreen),
        tile('key', t('নিজে key লিখুন'), t('সাইট যে setup key দেখায়, সেটা টাইপ বা পেস্ট করুন'), () => addView()),
        tile('upload', t('অন্য অ্যাপ থেকে আনুন'), 'Google Authenticator, Aegis, 2FAS, andOTP', () => addView({ focusImport: true }))),
      drop,
      h('div', { class: 'otp-how' },
        h('h3', {}, t('কীভাবে কাজ করে')),
        h('ol', {},
          step(1, t('ওয়েবসাইটের security সেটিংসে 2FA (two-factor) চালু করুন')),
          step(2, t('সাইট যে QR কোড দেখায়, সেটা এখানে স্ক্যান করুন')),
          step(3, t('এখানে দেখানো ৬ সংখ্যার কোড সাইটে বসিয়ে নিশ্চিত করুন'))),
        h('p', { class: 'otp-trust small' }, icon('lock', 14), t('গোপন key-গুলো আপনার master password দিয়ে encrypted থাকে।'))));
  }

  let dragId = null;

  function row(a, draggable) {
    const code = h('div', { class: 'otp-code mono' });
    const ring = h('span', { class: 'totp-ring', 'aria-hidden': 'true' });
    const secs = h('span', { class: 'totp-secs' });
    const next = h('div', { class: 'otp-next mono' });
    const bar = h('span', { class: 'otp-bar', 'aria-hidden': 'true' });
    const isHotp = a.kind === 'hotp';
    let copiedTimer = null;
    const flashCopied = () => {
      el.classList.add('copied');
      clearTimeout(copiedTimer);
      copiedTimer = setTimeout(() => el.classList.remove('copied'), 1400);
    };
    const copyNow = safe(async () => {
      let c = isHotp ? S.shown.get(a.id) : el._code;
      if (isHotp && !c) c = await hotpNext(a);
      if (c) { await opts.copyValue(c, 'totp'); flashCopied(); }
    });
    const el = h('div', {
      class: 'otp-row', tabindex: 0, role: 'button', draggable: draggable ? 'true' : null,
      'aria-label': t('{name}-এর কোড কপি করুন', { name: a.issuer || a.account }),
      title: t('ক্লিক করে কোড কপি করুন'),
      onclick: copyNow,
      onkeydown: (ev) => {
        if (ev.target !== el) return;
        if (ev.key === 'Enter') el.click();
        if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
          ev.preventDefault();
          const all = [...wrap.querySelectorAll('.otp-row')];
          all[all.indexOf(el) + (ev.key === 'ArrowDown' ? 1 : -1)]?.focus();
        }
      },
      ondragstart: (ev) => { dragId = a.id; el.classList.add('dragging'); ev.dataTransfer.effectAllowed = 'move'; },
      ondragend: () => { el.classList.remove('dragging'); dragId = null; },
      ondragover: (ev) => { if (dragId && dragId !== a.id) { ev.preventDefault(); el.classList.add('drop'); } },
      ondragleave: () => el.classList.remove('drop'),
      ondrop: safe(async (ev) => {
        ev.preventDefault();
        el.classList.remove('drop');
        if (!dragId || dragId === a.id) return;
        const ids = S.accounts.map((x) => x.id).filter((id) => id !== dragId);
        ids.splice(ids.indexOf(a.id), 0, dragId);
        const byId = new Map(S.accounts.map((x) => [x.id, x]));
        S.accounts = ids.map((id) => byId.get(id));
        await send('otp:reorder', { ids });
        listView();
      }),
    });
    el._account = a;
    el._paint = (sec) => {
      if (isHotp) {
        const c = S.shown.get(a.id);
        code.textContent = c ? formatCode(c) : '••• •••';
        code.classList.toggle('muted-code', !c);
        return;
      }
      const step = Math.floor(sec / a.period);
      const fetchedStep = Math.floor((Math.floor(S.now / 1000) + S.offset) / a.period);
      const current = step === fetchedStep ? a.code : step === fetchedStep + 1 ? a.next : null;
      el._code = current;
      const remaining = a.period - (sec % a.period);
      code.textContent = current ? formatCode(current) : '··· ···';
      const pct = String(Math.round((100 * remaining) / a.period));
      ring.style.setProperty('--p', pct);
      bar.style.setProperty('--p', pct);
      const low = remaining <= 5;
      ring.classList.toggle('low', low);
      bar.classList.toggle('low', low);
      code.classList.toggle('low', low);
      secs.textContent = num(remaining);
      next.textContent = low && step === fetchedStep && a.next ? `${t('পরের')}: ${formatCode(a.next)}` : '';
    };
    el.append(...[
      draggable && h('span', { class: 'otp-grip', 'aria-hidden': 'true', title: t('টেনে সাজান') }, icon('grip', 16)),
      otpAvatar(a, opts.compact ? 34 : 40),
      h('div', { class: 'otp-main' },
        h('div', { class: 'otp-name' },
          a.favorite && h('span', { class: 'fav' }, icon('star', 12)),
          h('b', {}, a.issuer || a.account || t('(নাম নেই)')),
          a.issuer && a.account && h('span', { class: 'otp-acct' }, ` · ${a.account}`),
          a.kind === 'steam' && h('span', { class: 'badge' }, 'Steam'),
          a.recoveryTotal > 0 && h('span', { class: `badge${a.recoveryLeft ? '' : ' warn'}`, title: t('ব্যাকআপ কোড বাকি') }, t('ব্যাকআপ {n}', { n: a.recoveryLeft }))),
        code,
        next),
      h('div', { class: 'otp-side' },
        isHotp
          ? iconButton('refresh', t('নতুন কোড বানান'), (ev) => { ev.stopPropagation(); safe(() => hotpNext(a))(); })
          : h('div', { class: 'otp-timer' }, ring, secs),
        !opts.compact && iconButton('copy', t('কোড কপি করুন'), (ev) => { ev.stopPropagation(); copyNow(); }, 'otp-copy'),
        iconButton('edit', t('এডিট করুন'), (ev) => { ev.stopPropagation(); editView(a.id); })),
      h('span', { class: 'otp-copied', 'aria-hidden': 'true' }, icon('check', 14), t('কপি হয়েছে')),
      !isHotp && bar].filter(Boolean));
    el._paint(nowSec());
    return el;
  }

  async function hotpNext(a) {
    const r = await send('otp:hotpNext', { id: a.id });
    S.shown.set(a.id, r.code);
    tick();
    return r.code;
  }

  let refetching = false;
  function tick() {
    if (!wrap.isConnected) { stop(); return; }
    const sec = nowSec();
    let stale = false;
    for (const el of wrap.querySelectorAll('.otp-row')) {
      el._paint(sec);
      const a = el._account;
      if (a.kind !== 'hotp' && !el._code) stale = true;
      if (a.kind !== 'hotp' && Math.floor(sec / a.period) !== Math.floor((Math.floor(S.now / 1000) + S.offset) / a.period)) stale = true;
    }
    if (stale && !refetching) {
      refetching = true;
      load({ refresh: true }).then(() => {
        const byId = new Map(S.accounts.map((a) => [a.id, a]));
        for (const el of wrap.querySelectorAll('.otp-row')) if (byId.has(el._account.id)) el._account = Object.assign(el._account, byId.get(el._account.id));
        tick();
      }, fail).finally(() => { refetching = false; });
    }
  }

  function start() {
    stop();
    S.timer = setInterval(tick, 500);
  }

  // ----- scanning -----

  /** Handle text read from a QR code or pasted. Returns true when it was used. */
  async function useText(text, form) {
    const v = String(text || '').trim();
    if (!v) return false;
    if (/otpauth-migration:/i.test(v) || v.split(/\r?\n/).filter((l) => /otpauth:/i.test(l)).length > 1 || /^[[{]/.test(v)) {
      await importTexts([v]);
      return true;
    }
    const p = parseOtpUri(v);
    if (!p) { toast(t('এটা 2FA QR কোড বা secret নয়।'), 'err', 3500); return false; }
    if (form) form.fill(p);
    else addView({ prefill: p });
    return true;
  }

  async function importTexts(texts) {
    const r = await send('otp:import', { texts });
    let msg = t('{n}টা অ্যাকাউন্ট যোগ হয়েছে', { n: r.added });
    if (r.duplicates) msg += ` · ${t('{n}টা আগেই ছিল', { n: r.duplicates })}`;
    if (r.invalid) msg += ` · ${t('{n}টা পড়া যায়নি', { n: r.invalid })}`;
    toast(msg, r.added || r.duplicates ? 'ok' : 'err', 4200);
    let waiting = '';
    for (const b of r.batches || []) {
      if (!S.batches.has(b.id)) S.batches.set(b.id, { size: b.size, seen: new Set() });
      S.batches.get(b.id).seen.add(b.index);
    }
    for (const [, b] of S.batches) {
      if (b.size > 1 && b.seen.size < b.size) waiting = t('Google Authenticator: {n}টার মধ্যে {m}টা QR স্ক্যান হয়েছে — পরেরটা স্ক্যান করুন।', { n: b.size, m: b.seen.size });
    }
    await load();
    if (waiting) { addView({ note: waiting }); return; }
    listView();
  }

  const scanTabNow = safe(async (form) => {
    const img = await opts.scanTab();
    if (!img) { toast(t('এই পেজের ছবি নেওয়া যায়নি।'), 'err'); return; }
    const text = await readQr(img);
    if (!text) { toast(t('এই পেজে কোনো QR কোড পাওয়া যায়নি। QR কোডটা পুরোপুরি দেখা যাচ্ছে কিনা দেখুন।'), 'err', 4500); return; }
    await useText(text, form);
  });

  const scanImages = safe(async (files, form) => {
    const texts = [];
    for (const f of files) {
      if (!f.type.startsWith('image/')) {
        texts.push(await f.text());
        continue;
      }
      const tx = await readQr(f);
      if (tx) texts.push(tx);
    }
    if (!texts.length) { toast(t('ছবিতে কোনো QR কোড পাওয়া যায়নি।'), 'err', 4000); return; }
    if (texts.length === 1) await useText(texts[0], form);
    else await importTexts(texts);
  });

  const scanScreen = safe(async (form) => {
    let blob;
    try { blob = await grabScreen(); } catch { return; } // the user cancelled the picker
    await scanImages([new File([blob], 'screen.png', { type: 'image/png' })], form);
  });

  // ----- add / edit -----

  async function loginOptions() {
    if (!S.logins) {
      try { S.logins = (await send('list')).entries.filter((e) => (e.type || 'login') === 'login'); } catch { S.logins = []; }
    }
    return S.logins;
  }

  function accountForm(existing, prefill) {
    const v = { ...(existing || {}), ...(prefill || {}) };
    const field = (name, attrs = {}) => h('input', { type: 'text', name, autocomplete: 'off', spellcheck: 'false', ...attrs });
    const issuer = field('issuer', { value: v.issuer || '', placeholder: t('যেমন: Google, GitHub') });
    const account = field('account', { value: v.account || '', placeholder: t('ইমেইল বা ইউজারনেম') });
    const secret = field('secret', {
      class: 'mono',
      placeholder: existing ? t('বদলাতে না চাইলে খালি রাখুন') : t('Base32 key বা otpauth:// লিংক'),
      value: prefill?.secret || '',
    });
    const kind = h('select', { name: 'kind' }, h('option', { value: 'totp' }, t('সময়-ভিত্তিক (TOTP)')), h('option', { value: 'hotp' }, t('কাউন্টার-ভিত্তিক (HOTP)')), h('option', { value: 'steam' }, 'Steam Guard'));
    kind.value = v.kind || 'totp';
    const algorithm = h('select', { name: 'algorithm' }, ...['SHA1', 'SHA256', 'SHA512'].map((x) => h('option', { value: x }, x)));
    algorithm.value = v.algorithm || 'SHA1';
    const digits = h('select', { name: 'digits' }, ...[6, 7, 8].map((x) => h('option', { value: String(x) }, num(x))));
    digits.value = String(v.digits || 6);
    const period = h('input', { type: 'number', name: 'period', min: 10, max: 300, value: v.period || 30 });
    const counter = h('input', { type: 'number', name: 'counter', min: 0, value: v.counter ?? 0 });
    const domains = field('domains', { value: (v.domains || []).join(', '), placeholder: 'google.com, accounts.google.com' });
    const linked = h('select', { name: 'linkedLoginId' }, h('option', { value: '' }, t('— কোনোটা না —')));
    loginOptions().then((list) => {
      linked.append(...list.map((e) => h('option', { value: e.id }, `${e.title || e.site}${e.username ? ` · ${e.username}` : ''}`)));
      linked.value = v.linkedLoginId || '';
    });
    const favorite = h('input', { type: 'checkbox', name: 'favorite', checked: !!v.favorite });

    // 2FA backup codes from the site, each with a "used" tick.
    const codes = (v.recoveryCodes || []).map((c) => ({ ...c }));
    const codeList = h('div', { class: 'recovery-list' });
    const codeCount = h('span');
    const paintCodes = () => {
      codeList.replaceChildren(...codes.map((c) => {
        const box = h('input', { type: 'checkbox', checked: c.used, onchange: () => { c.used = box.checked; paintCodes(); } });
        return h('label', { class: c.used ? 'used' : '' }, box, h('span', {}, c.code));
      }));
      const left = codes.filter((c) => !c.used).length;
      codeCount.textContent = codes.length ? ` (${t('{n}টা বাকি', { n: left })})` : '';
    };
    paintCodes();
    const newCodes = h('textarea', { class: 'mono small', rows: 3, spellcheck: 'false', placeholder: t('প্রতি লাইনে একটা কোড পেস্ট করুন') });
    const codesBlock = h('details', { class: 'more', open: codes.length ? true : null },
      h('summary', {}, t('ব্যাকআপ (recovery) কোড'), codeCount),
      h('p', { class: 'small muted' }, t('2FA চালু করার সময় সাইট যে এককালীন ব্যাকআপ কোড দেয়, সেগুলো এখানে রাখুন। একটা ব্যবহার করলে টিক দিন।')),
      codeList, newCodes);
    const preview = h('div', { class: 'otp-preview small muted' });
    const counterWrap = h('div', {}, h('label', {}, t('কাউন্টার')), counter);
    const periodWrap = h('div', {}, h('label', {}, t('সময় (সেকেন্ড)')), period);
    const paintKind = () => {
      counterWrap.hidden = kind.value !== 'hotp';
      periodWrap.hidden = kind.value === 'hotp';
      digits.disabled = algorithm.disabled = kind.value === 'steam';
    };
    kind.addEventListener('change', paintKind);
    paintKind();

    const fill = (p) => {
      if (p.issuer) issuer.value = p.issuer;
      if (p.account) account.value = p.account;
      secret.value = p.secret || '';
      kind.value = p.kind || 'totp';
      algorithm.value = p.algorithm || 'SHA1';
      digits.value = String(p.digits || 6);
      period.value = p.period || 30;
      counter.value = p.counter || 0;
      if (!domains.value && opts.siteHint) domains.value = opts.siteHint; // scanned on this site: offer the code here
      paintKind();
      preview.textContent = t('QR কোড থেকে পড়া হয়েছে — দেখে নিয়ে সেভ করুন।');
    };
    // A pasted otpauth:// link fills the other fields.
    secret.addEventListener('input', () => {
      if (!/^otpauth:/i.test(secret.value.trim())) return;
      const p = parseOtpUri(secret.value.trim());
      if (p) fill(p);
    });

    const read = () => ({
      type: 'otp',
      id: existing?.id,
      issuer: issuer.value.trim(),
      account: account.value.trim(),
      secret: secret.value.trim(),
      kind: kind.value,
      algorithm: algorithm.value,
      digits: Number(digits.value),
      period: Number(period.value),
      counter: Number(counter.value),
      domains: domains.value,
      linkedLoginId: linked.value,
      favorite: favorite.checked,
      title: issuer.value.trim() || account.value.trim(),
      tags: existing?.tags,
      note: existing?.note,
      recoveryCodes: [...codes, ...newCodes.value.split(/[\r\n,;]+|\t/).map((code) => ({ code: code.trim(), used: false })).filter((c) => c.code)],
    });

    const node = h('div', { class: 'otp-form' },
      h('div', { class: opts.compact ? '' : 'grid2' },
        h('div', {}, h('label', {}, t('সাইট / সার্ভিস')), issuer),
        h('div', {}, h('label', {}, t('অ্যাকাউন্ট')), account)),
      h('label', {}, t('গোপন key')), secret,
      preview,
      h('details', { class: 'more' },
        h('summary', {}, t('আরও অপশন')),
        h('div', { class: 'grid2' },
          h('div', {}, h('label', {}, t('ধরন')), kind),
          h('div', {}, h('label', {}, t('অ্যালগরিদম')), algorithm),
          h('div', {}, h('label', {}, t('সংখ্যা')), digits),
          periodWrap, counterWrap),
        h('label', {}, t('যে সাইটে কোড বসানো যাবে')), domains,
        h('label', {}, t('যে লগইনের সাথে যুক্ত')), linked),
      codesBlock,
      h('label', { class: 'check row' }, favorite, icon('star', 15), t('প্রিয় — তালিকার ওপরে রাখুন')));
    return { node, read, fill, focus: () => (existing ? issuer : secret).focus() };
  }

  function addView({ prefill = null, note = '', focusImport = false } = {}) {
    S.view = 'add';
    stop();
    const form = accountForm(null, prefill);
    const fileIn = h('input', { type: 'file', accept: 'image/*,.json,.2fas,.txt,application/json,text/plain', multiple: true, hidden: true, onchange: (ev) => { scanImages([...ev.target.files], form); ev.target.value = ''; } });
    const paste = h('textarea', {
      class: 'mono small', rows: 3, spellcheck: 'false',
      placeholder: t('otpauth://… বা otpauth-migration://… লিংক, বা Aegis / 2FAS / andOTP-এর export ফাইলের লেখা এখানে পেস্ট করুন'),
    });
    const drop = h('div', {
      class: 'otp-drop', tabindex: 0,
      ondragover: (ev) => { ev.preventDefault(); drop.classList.add('over'); },
      ondragleave: () => drop.classList.remove('over'),
      ondrop: (ev) => { ev.preventDefault(); drop.classList.remove('over'); scanImages([...ev.dataTransfer.files], form); },
      onclick: () => fileIn.click(),
      onkeydown: (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); fileIn.click(); } },
    }, icon('upload', 20), h('span', {}, t('QR-এর ছবি বা export ফাইল এখানে টেনে আনুন, বাছুন, বা Ctrl+V চাপুন')), fileIn);

    const save = safe(async (ev) => {
      ev.preventDefault();
      const entry = form.read();
      if (/otpauth-migration:/i.test(entry.secret)) { await importTexts([entry.secret]); return; }
      if (/^otpauth:/i.test(entry.secret)) {
        const p = parseOtpUri(entry.secret);
        if (p) Object.assign(entry, { ...p, issuer: entry.issuer || p.issuer, account: entry.account || p.account });
      }
      if (!normalizeOtp(entry)) { toast(errorText({ code: 'ENTRY_NEEDS_SECRET' }), 'err', 4000); return; }
      await send('save', { entry });
      toast(t('2FA অ্যাকাউন্ট যোগ হয়েছে'));
      await load();
      listView();
    });

    put(
      h('div', { class: 'bar' },
        iconButton('back', t('ফিরে যান'), () => listView()),
        h('div', { class: 'title' }, t('2FA অ্যাকাউন্ট যোগ করুন'))),
      note && h('div', { class: 'flash warn' }, note),
      h('div', { class: 'otp-scan' },
        opts.scanTab && h('button', { type: 'button', class: 'primary', onclick: () => scanTabNow(form) }, icon('scan'), t('এই পেজের QR স্ক্যান করুন')),
        !opts.compact && navigator.mediaDevices?.getDisplayMedia && h('button', { type: 'button', onclick: () => scanScreen(form) }, icon('scan'), t('স্ক্রিন থেকে QR স্ক্যান করুন')),
        drop),
      h('form', { class: 'card-ish', autocomplete: 'off', onsubmit: save },
        h('div', { class: 'or-line' }, t('অথবা নিজে লিখুন')),
        form.node,
        h('div', { class: 'form-actions' },
          h('button', { type: 'button', onclick: () => listView() }, t('বাতিল')),
          h('button', { type: 'submit', class: 'primary' }, t('সেভ করুন')))),
      h('div', { class: 'otp-import' },
        h('div', { class: 'or-line' }, t('অন্য অ্যাপ থেকে আনুন')),
        h('p', { class: 'small muted' }, t('Google Authenticator: ⋮ → Transfer accounts → Export accounts। ফোনে যে QR কোড(গুলো) দেখায়, সেগুলোর ছবি তুলে এখানে দিন, বা কম্পিউটারের স্ক্রিনে খুলে স্ক্যান করুন।')),
        paste,
        h('div', { class: 'row', style: 'justify-content:flex-end;margin-top:6px' },
          h('button', { type: 'button', onclick: safe(async () => {
            if (!paste.value.trim()) { paste.focus(); return; }
            await importTexts([paste.value]);
          }) }, icon('upload'), t('Import করুন')))));
    if (focusImport) paste.focus(); else if (!prefill) form.focus();
  }

  const editView = safe(async (id) => {
    S.view = 'edit';
    stop();
    const { entry } = await send('get', { id });
    const form = accountForm(entry);
    const save = safe(async (ev) => {
      ev.preventDefault();
      const e = form.read();
      if (/^otpauth:/i.test(e.secret)) { const p = parseOtpUri(e.secret); if (p) Object.assign(e, p); }
      await send('save', { entry: e });
      toast(t('সেভ হয়েছে'));
      await load();
      listView();
    });
    put(
      h('div', { class: 'bar' },
        iconButton('back', t('ফিরে যান'), () => listView()),
        h('div', { class: 'title' }, entry.issuer || entry.account || t('2FA অ্যাকাউন্ট'))),
      h('form', { autocomplete: 'off', onsubmit: save },
        form.node,
        h('div', { class: 'form-actions' },
          h('button', { type: 'button', onclick: () => listView() }, t('বাতিল')),
          h('button', { type: 'submit', class: 'primary' }, t('সেভ করুন')))),
      h('div', { class: 'actions-col' },
        h('button', { class: 'block', onclick: () => revealView([id]) }, icon('qr'), t('QR কোড ও key দেখান')),
        h('button', { class: 'danger block', onclick: safe(async () => {
          if (!confirm(t('“{name}” ট্র্যাশে পাঠাবেন? এর 2FA কোড আর দেখাবে না। ৩০ দিনের মধ্যে ভল্ট পেজের “ট্র্যাশ” থেকে ফেরত আনা যাবে।', { name: entry.issuer || entry.account }))) return;
          await send('delete', { id });
          toast(t('ট্র্যাশে পাঠানো হয়েছে'));
          await load();
          listView();
        }) }, icon('trash'), t('মুছে ফেলুন'))));
    form.focus();
  });

  // ----- password prompt, export, settings -----

  function askPassword(text) {
    return new Promise((resolve) => {
      const input = h('input', { type: 'password', autocomplete: 'off', 'aria-label': 'Master password' });
      const dlg = h('dialog', { class: 'otp-dialog' });
      const done = (v) => { input.value = ''; dlg.close(); dlg.remove(); resolve(v); };
      dlg.append(h('form', { method: 'dialog', autocomplete: 'off', onsubmit: (ev) => { ev.preventDefault(); done(input.value); } },
        h('h3', {}, t('Master password দিন')),
        h('p', { class: 'small muted' }, text),
        input,
        h('div', { class: 'form-actions' },
          h('button', { type: 'button', onclick: () => done(null) }, t('বাতিল')),
          h('button', { type: 'submit', class: 'primary' }, t('ঠিক আছে')))));
      dlg.addEventListener('cancel', (ev) => { ev.preventDefault(); done(null); });
      document.body.append(dlg);
      dlg.showModal();
      input.focus();
    });
  }

  async function secretsFor(ids, why) {
    const pw = await askPassword(why);
    if (pw == null) return null;
    return (await send('otp:export', { password: pw, ids })).accounts;
  }

  const revealView = safe(async (ids) => {
    const accounts = await secretsFor(ids, t('গোপন key দেখাতে আবার master password লাগবে।'));
    if (!accounts?.length) return;
    S.view = 'reveal';
    const a = accounts[0];
    const uri = buildOtpUri(a);
    let shown = false;
    const keyText = h('div', { class: 'mono otp-secret' });
    const paintKey = () => { keyText.textContent = shown ? a.secret.replace(/(.{4})/g, '$1 ').trim() : '•••• •••• •••• ••••'; };
    paintKey();
    put(
      h('div', { class: 'bar' },
        iconButton('back', t('ফিরে যান'), () => editView(a.id)),
        h('div', { class: 'title' }, a.issuer || a.account)),
      h('div', { class: 'otp-qr' }, qrCanvas(uri, opts.compact ? 220 : 260),
        h('p', { class: 'small muted' }, t('অন্য ফোন বা অ্যাপে এই অ্যাকাউন্ট যোগ করতে QR কোডটা স্ক্যান করুন।'))),
      h('div', { class: 'group' },
        h('div', { class: 'field' },
          h('div', { class: 'field-body' }, h('div', { class: 'field-label' }, t('গোপন key')), keyText),
          iconButton('eye', t('দেখুন/লুকান'), () => { shown = !shown; paintKey(); }),
          iconButton('copy', t('কপি'), () => opts.copyValue(a.secret, 'secret'))),
        h('div', { class: 'field' },
          h('div', { class: 'field-body' }, h('div', { class: 'field-label' }, 'otpauth://'), h('div', { class: 'small muted', style: 'overflow-wrap:anywhere' }, t('লিংকে গোপন key আছে'))),
          iconButton('copy', t('কপি'), () => opts.copyValue(uri, 'secret')))));
  });

  function toolsView() {
    S.view = 'tools';
    stop();
    const offset = h('input', { type: 'number', min: -300, max: 300, value: S.offset, style: 'width:90px' });
    const menu = (iconName, title, sub, onclick) => h('button', { class: 'menu-item', onclick }, icon(iconName, 20), h('span', { class: 'grow' }, title, sub && h('small', {}, sub)));
    put(
      h('div', { class: 'bar' },
        iconButton('back', t('ফিরে যান'), () => listView()),
        h('div', { class: 'title' }, t('Import, export ও সেটিংস'))),
      h('div', { class: 'section-title' }, h('span', {}, t('আনুন'))),
      h('div', { class: 'group' },
        menu('upload', t('Google Authenticator বা অন্য অ্যাপ থেকে'), t('QR কোড, Aegis, 2FAS, andOTP, Bitwarden'), () => addView({ focusImport: true })),
        menu('key', t('লগইনে রাখা 2FA secret থেকে'), S.unmoved ? t('{n}টা এখনো এখানে নেই', { n: S.unmoved }) : t('সব আগেই এখানে আছে'), safe(async () => {
          const r = await send('otp:fromLogins');
          toast(t('{n}টা অ্যাকাউন্ট যোগ হয়েছে', { n: r.added }));
          await load();
          listView();
        }))),
      h('div', { class: 'section-title' }, h('span', {}, t('অন্য জায়গায় নিন'))),
      h('div', { class: 'group' },
        menu('qr', t('Google Authenticator-এ নিন'), t('ফোনের Google Authenticator দিয়ে স্ক্যান করার QR কোড'), () => exportView('google')),
        menu('qr', t('প্রতিটা অ্যাকাউন্টের QR কোড'), t('যেকোনো authenticator অ্যাপে চলে'), () => exportView('each')),
        menu('download', t('otpauth লিংকের ফাইল (.txt)'), t('সাবধান: ফাইলে সব গোপন key খোলা অবস্থায় থাকে'), () => exportView('file'))),
      h('div', { class: 'section-title' }, h('span', {}, t('ঘড়ি'))),
      h('div', { class: 'group' },
        h('div', { class: 'gen-row' },
          h('span', { class: 'grow' }, t('ঘড়ির সংশোধন (সেকেন্ড)'), h('small', { class: 'muted', style: 'display:block;font-size:12px' }, t('কম্পিউটারের ঘড়ি ভুল হলে কোড মেলে না। সাধারণত ০ রাখুন।'))),
          offset,
          h('button', { class: 'small-btn', onclick: safe(async () => {
            await send('setSettings', { otpOffsetSeconds: Number(offset.value) || 0 });
            await load();
            toast(t('সেভ হয়েছে'));
          }) }, t('সেভ')))));
  }

  const exportView = safe(async (mode) => {
    if (!S.accounts.length) { toast(t('এখনো কোনো 2FA অ্যাকাউন্ট নেই'), 'err'); return; }
    const why = mode === 'file'
      ? t('এই ফাইলে সব 2FA secret খোলা থাকবে। যার হাতে ফাইল যাবে, সে-ই আপনার 2FA কোড বানাতে পারবে।')
      : t('QR কোডে আপনার 2FA secret থাকে। কেউ যেন স্ক্রিনের ছবি না তোলে।');
    const accounts = await secretsFor(null, why);
    if (!accounts) return;
    if (mode === 'file') {
      downloadText(`${accounts.map(buildOtpUri).join('\n')}\n`, `securevault-2fa-${new Date().toISOString().slice(0, 10)}.txt`);
      toast(t('{n}টা অ্যাকাউন্ট ফাইলে নেওয়া হয়েছে', { n: accounts.length }));
      return;
    }
    S.view = 'export';
    const pages = mode === 'google'
      ? encodeMigration(accounts).map((uri, i, all) => ({ uri, label: t('QR {i} / {n}', { i: i + 1, n: all.length }), sub: '' }))
      : accounts.map((a) => ({ uri: buildOtpUri(a), label: a.issuer || a.account, sub: a.issuer ? a.account : '' }));
    const skipped = mode === 'google' ? accounts.filter((a) => a.kind === 'steam').length : 0;
    let i = 0;
    const holder = h('div', { class: 'otp-qr' });
    const counter = h('div', { class: 'small muted' });
    const prev = h('button', { onclick: () => { i = Math.max(0, i - 1); paint(); } }, icon('back'), t('আগের'));
    const nextBtn = h('button', { class: 'primary', onclick: () => { i = Math.min(pages.length - 1, i + 1); paint(); } }, t('পরের'));
    function paint() {
      const p = pages[i];
      holder.replaceChildren(qrCanvas(p.uri, opts.compact ? 240 : 300), h('b', {}, p.label), p.sub ? h('div', { class: 'small muted' }, p.sub) : '');
      counter.textContent = t('{i} / {n}', { i: i + 1, n: pages.length });
      prev.disabled = i === 0;
      nextBtn.disabled = i === pages.length - 1;
    }
    put(
      h('div', { class: 'bar' },
        iconButton('back', t('ফিরে যান'), () => toolsView()),
        h('div', { class: 'title' }, mode === 'google' ? t('Google Authenticator-এ নিন') : t('প্রতিটা অ্যাকাউন্টের QR কোড'))),
      mode === 'google' && h('p', { class: 'small muted' }, t('ফোনে Google Authenticator খুলে: + → Scan a QR code। একাধিক QR থাকলে একটার পর একটা স্ক্যান করুন।')),
      skipped > 0 && h('div', { class: 'flash warn' }, t('{n}টা Steam অ্যাকাউন্ট Google Authenticator-এ চলে না, তাই বাদ দেওয়া হয়েছে।', { n: skipped })),
      holder,
      h('div', { class: 'row', style: 'justify-content:center;margin-top:10px' }, prev, counter, nextBtn));
    paint();
  });

  // Ctrl+V of an image or an otpauth link anywhere in the authenticator.
  const onPaste = (ev) => {
    if (!wrap.isConnected) { document.removeEventListener('paste', onPaste); return; }
    if (S.view !== 'list' && S.view !== 'add') return;
    const files = [...(ev.clipboardData?.files || [])].filter((f) => f.type.startsWith('image/'));
    if (files.length) { ev.preventDefault(); scanImages(files, null); return; }
    const text = ev.clipboardData?.getData('text') || '';
    const target = ev.target;
    if (S.view === 'list' && /^otpauth(-migration)?:/i.test(text.trim()) && !(target instanceof HTMLTextAreaElement)) {
      ev.preventDefault();
      safe(() => useText(text))();
    }
  };
  document.addEventListener('paste', onPaste);

  // ----- start -----
  (async () => {
    try {
      await load();
      if (opts.startScan && opts.scanTab) { listView(); await scanTabNow(); return; }
      listView();
    } catch (e) {
      fail(e);
    }
  })();

  return {
    destroy() { stop(); document.removeEventListener('paste', onPaste); },
    refresh: safe(async () => { await load(); if (S.view === 'list') listView(); }),
  };
}
