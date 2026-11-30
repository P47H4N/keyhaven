import { installErrorLog } from '../lib/errorlog.js';
import {
  send, h, $, show, icon, iconButton, avatar, displayTitle, usernameText, entrySub,
  errorText, flash, copyText, toast, toBn, formatDate, bindReveal, totpView,
  t, getLang, setLang, translateDom, TYPE_ICON, TYPE_LABEL,
} from '../lib/ui.js';
import { generatePassword, passwordStrength, STRENGTH_LABELS } from '../lib/generator.js';
import { WORDS } from '../lib/wordlist.js';
import { buildEditor, loginDefaults, saveAttachment, wifiQr } from '../lib/editor.js';
import { FIELD_TYPES } from '../lib/itemtypes.js';
import { sizeLabel } from '../lib/attachments.js';
import { mountAuthenticator } from '../lib/authenticator.js';

installErrorLog('popup');

const main = $('#main');

// Non-secret UI preferences remembered between popup opens.
const prefs = (() => {
  try { return JSON.parse(localStorage.getItem('svPopupPrefs') || '{}'); } catch { return {}; }
})();
const savePrefs = () => localStorage.setItem('svPopupPrefs', JSON.stringify(prefs));

const S = {
  tabId: null,
  status: null,
  tab: { site: null, origin: null, matches: [], pending: null },
  entries: [],
  query: '',
  filter: 'all', // all | login | card | note | identity | fav
  sort: prefs.sort === 'recent' ? 'recent' : 'name',
  view: localStorage.getItem('svPopupTab') === 'otp' ? 'otp' : 'list', // reopen on the tab used last
  otp: null, // the mounted authenticator
  entry: null, // full entry (with secrets) only while the detail/edit view is open
  gen: {
    mode: 'password', length: 20, upper: true, lower: true, digits: true, symbols: true,
    words: 8, sep: '-', caps: true, number: true,
    ...(prefs.gen || {}),
  },
  newType: 'login',
  prefill: null, // values for a new item (e.g. a password made in the generator)
};

const showUsernames = () => !!S.status?.settings?.showUsernames;
const stop = (fn) => (ev) => { ev.stopPropagation(); fn(ev); };

translateDom(document.body);

function mount(...nodes) {
  main.replaceChildren(h('div', { class: 'view' }, ...nodes));
  main.scrollTop = 0;
}

function openVaultPage(hash = '') {
  chrome.tabs.create({ url: chrome.runtime.getURL('options/options.html') + hash });
  window.close();
}

function handleError(e) {
  if (e?.code === 'LOCKED') { S.entry = null; render(); return; }
  toast(errorText(e), 'err', 3500);
}

const safe = (fn) => async (...args) => {
  try { await fn(...args); } catch (e) { handleError(e); }
};

/** Briefly turn an icon button into a green check, so a copy is visibly confirmed. */
function confirmButton(btn) {
  if (!btn?.classList?.contains('icon-btn')) return;
  const old = [...btn.childNodes];
  btn.classList.add('done');
  btn.replaceChildren(icon('check'));
  clearTimeout(btn._done);
  btn._done = setTimeout(() => { btn.classList.remove('done'); btn.replaceChildren(...old); }, 1200);
}

// ---------- header + tab bar ----------

function paintHeader(state) {
  const unlocked = state === 'unlocked';
  const status = $('#brandStatus');
  if (unlocked) {
    status.replaceChildren(h('span', { class: 'dot' }), t('খোলা · {n}টা আইটেম', { n: toBn(S.status.count ?? 0) }));
  } else if (state === 'locked') {
    status.replaceChildren(h('span', { class: 'dot off' }), t('লক করা'));
  } else {
    status.replaceChildren();
  }
  $('#headerActions').replaceChildren(...[
    iconButton('external', t('পুরো ভল্ট খুলুন'), () => openVaultPage()),
    unlocked && iconButton('lock', t('এখনই লক করুন'), safe(async () => { await send('lock'); S.entry = null; await render(); })),
  ].filter(Boolean));
  show($('#tabbar'), unlocked);
}

document.querySelectorAll('[data-icon]').forEach((s) => s.replaceWith(icon(s.dataset.icon, 20)));
document.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => { S.entry = null; go(b.dataset.go); }));

function markTab(view) {
  const tab = view === 'detail' || view === 'edit' ? 'list' : view;
  document.querySelectorAll('[data-go]').forEach((b) => {
    if (b.dataset.go === tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
}

// ---------- top-level state ----------

async function render() {
  S.status = await send('status');
  if (S.status.settings.language !== getLang()) {
    setLang(S.status.settings.language);
    location.reload();
    return;
  }
  if (!S.status.hasVault) { paintHeader('setup'); return setupView(); }
  if (!S.status.unlocked) { paintHeader('locked'); return lockedView(); }
  await loadData();
  paintHeader('unlocked');
  go(S.view === 'detail' || S.view === 'edit' ? 'list' : S.view);
}

async function loadData() {
  const [forTab, list] = await Promise.all([
    S.tabId != null ? send('forTab', { tabId: S.tabId }) : Promise.resolve(S.tab),
    send('list'),
  ]);
  S.tab = forTab;
  S.entries = list.entries;
  if (S.status) S.status.count = list.entries.length;
}

const VIEW_NAMES = { list: 'ভল্ট', otp: '2FA কোড', gen: 'জেনারেটর', more: 'আরও', detail: 'বিস্তারিত', edit: 'এডিট' };
const announcer = h('div', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
document.body.append(announcer);

function go(view) {
  S.view = view;
  markTab(view);
  announcer.textContent = t(VIEW_NAMES[view] || '');
  if (view !== 'detail' && view !== 'edit') S.entry = null;
  if (view !== 'edit') S.prefill = null;
  if (view === 'list' || view === 'otp') localStorage.setItem('svPopupTab', view);
  S.otp?.destroy();
  S.otp = null;
  ({ list: listView, otp: otpView, gen: genView, more: moreView, detail: () => detailView(S.entry), edit: () => editView(S.entry) })[view]();
}

// ---------- authenticator (2FA codes) ----------

function otpView() {
  const box = h('div');
  mount(box);
  S.otp = mountAuthenticator(box, {
    compact: true,
    copyValue,
    siteHint: S.tab.site || '',
    // The popup may photograph the tab it was opened on (activeTab) to find a 2FA QR code there.
    scanTab: async () => {
      try { return await chrome.tabs.captureVisibleTab(null, { format: 'png' }); } catch { return null; }
    },
    onLocked: () => render(),
  });
}

// ---------- setup / locked ----------

function setupView() {
  mount(h('div', { class: 'center-view' },
    h('div', { class: 'lock-badge' }, icon('shield', 32)),
    h('h2', {}, t('আপনার পাসওয়ার্ডে একটা তালা লাগান')),
    h('p', { class: 'muted' }, t('একটা master password দিয়ে vault তৈরি করুন। সব ডেটা শুধু এই কম্পিউটারে, encrypted অবস্থায় থাকবে।')),
    h('button', { class: 'primary block', onclick: () => openVaultPage() }, t('সেটআপ শুরু করুন'))));
}

function lockedView({ forceMaster = false } = {}) {
  const quick = S.status.quick || {};
  const usePin = quick.available && quick.pin && !forceMaster;
  const caps = h('div', { class: 'caps', hidden: true }, icon('alert', 14), t('Caps Lock চালু আছে'));
  const input = h('input', {
    type: 'password', autocomplete: 'off',
    placeholder: usePin ? 'PIN' : 'Master password', 'aria-label': usePin ? 'PIN' : 'Master password',
    inputmode: usePin ? 'numeric' : null,
    onkeyup: (ev) => show(caps, !!ev.getModifierState?.('CapsLock')),
    onkeydown: (ev) => show(caps, !!ev.getModifierState?.('CapsLock')),
  });
  const reveal = h('button', { type: 'button', class: 'icon-btn reveal', title: t('দেখুন'), 'aria-label': t('দেখুন') });
  bindReveal(reveal, input);
  const msg = h('div', { class: 'flash err', hidden: true });
  const label = t('Unlock করুন');
  const btn = h('button', { type: 'submit', class: 'primary block' }, icon('lock', 17), label);
  if (S.status.lockoutWaitMs > 0 && !usePin) flash(msg, errorText({ code: 'WAIT', waitMs: S.status.lockoutWaitMs }), 'err', 0);

  const form = h('form', { autocomplete: 'off', onsubmit: async (ev) => {
    ev.preventDefault();
    if (!input.value) { input.focus(); return; }
    btn.disabled = true;
    btn.replaceChildren(t('খোলা হচ্ছে…'));
    try {
      await send(usePin ? 'unlockPin' : 'unlock', usePin ? { pin: input.value } : { password: input.value });
      input.value = '';
      S.view = localStorage.getItem('svPopupTab') === 'otp' ? 'otp' : 'list';
      await render();
    } catch (e) {
      if (e.code === 'QUICK_LOCKED_OUT' || e.code === 'QUICK_UNAVAILABLE') {
        S.status = await send('status');
        lockedView({ forceMaster: true });
        toast(errorText(e), 'err', 4000);
        return;
      }
      flash(msg, errorText(e), 'err', 0);
      input.select();
      btn.disabled = false;
      btn.replaceChildren(icon('lock', 17), label);
    }
  } }, h('div', { class: 'pw-wrap' }, input, reveal), caps, msg, h('div', { style: 'margin-top:12px' }, btn));

  const alt = [];
  if (quick.available && quick.hello && !forceMaster) {
    alt.push(h('button', { class: 'block', style: 'margin-top:8px;height:42px', onclick: () => openVaultPage('#hello') }, icon('fingerprint'), t('Windows Hello দিয়ে খুলুন')));
  }
  if (usePin) alt.push(h('button', { class: 'link-btn', onclick: () => lockedView({ forceMaster: true }) }, t('Master password দিয়ে খুলুন')));
  else if (quick.available && quick.pin) alt.push(h('button', { class: 'link-btn', onclick: () => lockedView() }, t('PIN দিয়ে খুলুন')));
  alt.push(h('button', { class: 'link-btn', onclick: () => openVaultPage('#recover') }, t('Master password ভুলে গেছেন?')));

  mount(h('div', { class: 'center-view' },
    h('div', { class: 'lock-badge' }, icon('lock', 30)),
    h('h2', {}, t('Vault লক করা আছে')),
    h('p', { class: 'muted small' }, usePin ? t('খুলতে আপনার PIN দিন।') : t('খুলতে আপনার master password দিন।')),
    form, ...alt));
  input.focus();
}

// ---------- list ----------

function pendingBanner() {
  const p = S.tab.pending;
  if (!p || p.mode === 'same') return null;
  const who = p.username ? usernameText(p.username, showUsernames()) : t('এই অ্যাকাউন্টের');
  const text = p.mode === 'update'
    ? t('{site}-এ {who} পাসওয়ার্ড বদলেছে। আপডেট করবেন?', { site: p.site, who })
    : t('{site}-এর {who} পাসওয়ার্ড সেভ করবেন?', { site: p.site, who });
  const box = h('div', { class: 'pending' }, icon(p.mode === 'update' ? 'refresh' : 'key', 18), h('div', { class: 'grow' }, h('p', {}, text),
    h('div', { class: 'row' },
      h('button', { class: 'primary', onclick: safe(async () => {
        const r = await send('pendingAction', { tabId: S.tabId, action: 'save' });
        toast(r.updated ? t('পাসওয়ার্ড আপডেট হয়েছে') : t('সেভ হয়েছে'));
        await loadData();
        listView();
      }) }, p.mode === 'update' ? t('আপডেট করুন') : t('সেভ করুন')),
      h('button', { onclick: safe(async () => {
        await send('pendingAction', { tabId: S.tabId, action: 'dismiss' });
        S.tab.pending = null;
        box.remove();
      }) }, t('এখন না')))));
  return box;
}

/** `text` with every match of `q` wrapped in <mark>. */
function highlight(text, q) {
  const s = String(text ?? '');
  if (!q) return s;
  const out = [];
  const low = s.toLowerCase();
  let i = 0;
  for (let j = low.indexOf(q); j !== -1 && q; j = low.indexOf(q, i)) {
    if (j > i) out.push(s.slice(i, j));
    out.push(h('mark', {}, s.slice(j, j + q.length)));
    i = j + q.length;
  }
  out.push(s.slice(i));
  return out;
}

function itemRow(e, fillable, q = '') {
  const type = e.type || 'login';
  const sub = entrySub(e, showUsernames());
  const row = h('div', {
    class: 'item', tabindex: 0, role: 'button', 'aria-label': t('{name} খুলুন', { name: displayTitle(e) }),
    onclick: () => openDetail(e.id),
    onkeydown: (ev) => {
      if (ev.target !== row || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      const k = ev.key.toLowerCase();
      if (ev.key === 'Enter') openDetail(e.id);
      else if (k === 'c' && type === 'login') { ev.preventDefault(); copyField(e.id, 'password'); }
      else if (k === 'u' && type === 'login' && e.username) { ev.preventDefault(); copyField(e.id, 'username'); }
      else if (k === 'f' && type === 'login' && fillable) { ev.preventDefault(); fill(e.id); }
      else if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
        ev.preventDefault();
        const items = [...main.querySelectorAll('.item')];
        const i = items.indexOf(row) + (ev.key === 'ArrowDown' ? 1 : -1);
        if (i < 0) main.querySelector('.search input')?.focus(); else items[i]?.focus();
      }
    },
  },
  avatar(e, 38),
  h('div', { class: 'item-text' },
    h('div', { class: 'item-title' }, e.favorite && h('span', { class: 'fav', 'aria-label': t('প্রিয়') }, icon('star', 13)), h('span', { class: 't' }, highlight(displayTitle(e), q)),
      e.passkeys > 0 && h('span', { class: 'pk-mark', title: t('Passkey আছে'), 'aria-label': t('Passkey আছে') }, icon('passkey', 13))),
    h('div', { class: 'item-sub' }, q && showUsernames() ? highlight(sub, q) : sub)),
  h('div', { class: 'item-actions' },
    type === 'login' && e.hasTotp && iconButton('code', t('2FA কোড কপি'), stop((ev) => copyTotp(e.id, ev.currentTarget)), 'hover-only'),
    type === 'login' && e.username && iconButton('user', t('ইউজারনেম কপি'), stop((ev) => copyField(e.id, 'username', ev.currentTarget)), 'hover-only'),
    type === 'login' && e.hasPassword !== false && iconButton('key', t('পাসওয়ার্ড কপি'), stop((ev) => copyField(e.id, 'password', ev.currentTarget))),
    type === 'card' && iconButton('copy', t('কার্ড নম্বর কপি'), stop((ev) => copyField(e.id, 'number', ev.currentTarget))),
    e.copyKey && iconButton('copy', t('কপি'), stop((ev) => copyField(e.id, e.copyKey, ev.currentTarget))),
    type === 'login' && fillable && h('button', { type: 'button', class: 'primary fill-btn', title: t('এই পেজে বসান'), onclick: stop(() => fill(e.id)) }, icon('fill', 15), t('বসান'))));
  return row;
}

function sectionTitle(title, count, extra) {
  return h('div', { class: 'section-title' }, h('span', {}, title),
    h('span', { class: 'row', style: 'gap:6px' }, extra, count != null && h('span', { class: 'count' }, toBn(count))));
}

const FILTERS = [['all', 'সব'], ['fav', 'প্রিয়'], ['login', 'লগইন'], ['passkey', 'Passkey'], ['card', 'কার্ড'], ['note', 'নোট'], ['identity', 'ঠিকানা'],
  ...Object.entries(FIELD_TYPES).map(([k, v]) => [k, v.label])];

const inFilter = (e, k) => (k === 'all' ? true : k === 'fav' ? e.favorite : k === 'passkey' ? e.passkeys > 0 : (e.type || 'login') === k);
const filterCount = (k) => S.entries.filter((e) => inFilter(e, k)).length;

function matchesFilter(e) {
  return inFilter(e, S.filter);
}

function matchesQuery(e, q) {
  return [e.title, e.site, e.username, e.url, e.sub, ...(e.tags || []), ...(e.urls || [])].some((v) => v?.toLowerCase().includes(q));
}

function sorted(list) {
  if (S.sort !== 'recent') return list;
  return [...list].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

function listView() {
  const results = h('div');
  const clear = iconButton('x', t('মুছুন'), () => { search.value = ''; S.query = ''; syncSearch(); paint(); search.focus(); }, 'clear');
  const kbd = h('span', { class: 'kbd' }, '/');
  let raf = 0;
  const search = h('input', {
    type: 'search', placeholder: t('সব আইটেমে খুঁজুন (ট্যাগও)'), 'aria-label': t('খুঁজুন'), value: S.query,
    oninput: (ev) => {
      S.query = ev.target.value;
      syncSearch();
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(paint); // one repaint per frame while typing fast
    },
    onkeydown: (ev) => {
      if (ev.key === 'ArrowDown') { ev.preventDefault(); main.querySelector('.item')?.focus(); }
      if (ev.key === 'Enter') main.querySelector('.item')?.click();
      if (ev.key === 'Escape' && search.value) { ev.preventDefault(); ev.stopPropagation(); clear.click(); }
    },
  });
  const syncSearch = () => { show(clear, !!S.query); show(kbd, !S.query); };
  syncSearch();

  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': t('ধরন') });
  const paintChips = () => chips.replaceChildren(...FILTERS
    .map(([k, label]) => [k, label, filterCount(k)])
    .filter(([k, , n]) => k === 'all' || n > 0)
    .map(([k, label, n]) => h('button', {
      type: 'button', class: 'chip', 'aria-pressed': String(S.filter === k),
      onclick: () => { S.filter = k; paintChips(); paint(); },
    }, t(label), h('span', { class: 'n' }, toBn(n)))));

  const sortBtn = () => h('button', {
    type: 'button', class: 'sort-btn', title: t('সাজানোর ধরন বদলান'),
    onclick: () => { S.sort = S.sort === 'name' ? 'recent' : 'name'; prefs.sort = S.sort; savePrefs(); paint(); },
  }, icon('sort', 13), S.sort === 'name' ? t('নাম অনুযায়ী') : t('সাম্প্রতিক'));

  function paint() {
    const q = S.query.trim().toLowerCase();
    const matchIds = new Set(S.tab.matches.map((m) => m.id));
    const visible = sorted(S.entries.filter(matchesFilter));
    const nodes = [];
    if (q) {
      const found = visible.filter((e) => matchesQuery(e, q));
      if (found.length) {
        nodes.push(sectionTitle(t('ফলাফল'), found.length, sortBtn()),
          h('div', { class: 'group' }, ...found.map((e) => itemRow(e, matchIds.has(e.id), q))));
      } else {
        nodes.push(h('div', { class: 'empty' }, h('div', { class: 'empty-ico' }, icon('search', 26)),
          h('p', {}, t('“{q}” পাওয়া যায়নি।', { q: S.query })),
          h('button', { class: 'primary', onclick: () => { S.newType = 'login'; S.prefill = { title: S.query.trim() }; go('edit'); } }, icon('plus', 16), t('নতুন আইটেম হিসেবে যোগ করুন'))));
      }
    } else {
      const showSite = S.tab.site && S.filter === 'all';
      if (showSite) {
        nodes.push(h('div', { class: 'section-title' }, h('span', {}, t('এই সাইটে'), ' · ', h('span', { class: 'site-name' }, S.tab.site))),
          h('div', { class: 'group here' }, ...(S.tab.matches.length
            ? S.tab.matches.map((e) => itemRow(e, true))
            : [h('div', { class: 'nudge' }, h('span', {}, t('এই সাইটের কিছু সেভ করা নেই।')),
              h('button', { class: 'primary', onclick: () => { S.newType = 'login'; go('edit'); } }, icon('plus', 15), t('যোগ করুন')))])));
      }
      // Items already shown under "this site" are not repeated below.
      const rest = showSite ? visible.filter((e) => !matchIds.has(e.id)) : visible;
      if (rest.length) {
        const title = S.filter === 'all' ? (showSite && matchIds.size ? t('অন্য আইটেম') : t('সব আইটেম')) : t(FILTERS.find(([k]) => k === S.filter)[1]);
        nodes.push(sectionTitle(title, rest.length, sortBtn()),
          h('div', { class: 'group' }, ...rest.map((e) => itemRow(e, matchIds.has(e.id)))));
      } else if (!S.entries.length) {
        nodes.push(h('div', { class: 'empty' }, h('div', { class: 'empty-ico' }, icon('shield', 28)),
          h('p', {}, t('ভল্ট এখনো খালি। Chrome বা অন্য password manager থেকে পাসওয়ার্ডগুলো নিয়ে আসুন।')),
          h('div', { class: 'row', style: 'justify-content:center' },
            h('button', { class: 'primary', onclick: () => openVaultPage('#import') }, icon('upload', 16), t('Import করুন')),
            h('button', { onclick: () => { S.newType = 'login'; go('edit'); } }, icon('plus', 16), t('যোগ করুন')))));
      }
    }
    results.replaceChildren(...nodes);
  }

  mount(
    h('div', { class: 'search' }, h('div', { class: 'row' },
      h('div', { class: 'search-box' }, icon('search', 17), search, kbd, clear),
      h('button', { type: 'button', class: 'primary add-btn', title: t('নতুন আইটেম'), 'aria-label': t('নতুন আইটেম'), onclick: () => { S.newType = S.filter in TYPE_ICON && S.filter !== 'otp' ? S.filter : 'login'; go('edit'); } }, icon('plus', 20))),
    chips),
    pendingBanner(),
    results);
  paintChips();
  paint();
  search.focus();
}

const openDetail = safe(async (id) => {
  const { entry } = await send('get', { id });
  S.entry = { ...entry, site: S.entries.find((x) => x.id === id)?.site };
  go('detail');
});

const fill = safe(async (id) => {
  await send('fillTab', { tabId: S.tabId, id });
  window.close();
});

async function copyValue(value, kind, btn = document.activeElement) {
  if (kind === 'password' || kind === 'secret' || kind === 'totp') {
    const secs = await copyText(value, { secret: true });
    const what = kind === 'totp' ? t('2FA কোড') : kind === 'password' ? t('পাসওয়ার্ড') : t('গোপন তথ্য');
    toast(secs ? t('{what} কপি হয়েছে · {n} সেকেন্ড পর মুছে যাবে', { what, n: secs }) : t('{what} কপি হয়েছে', { what }));
  } else {
    await copyText(value);
    toast(kind === 'username' ? t('ইউজারনেম কপি হয়েছে') : t('কপি হয়েছে'));
  }
  confirmButton(btn);
}

const copyField = safe(async (id, field, btn) => {
  const value = S.entry?.id === id ? S.entry[field] : (await send('get', { id })).entry[field];
  const kind = field === 'password' ? 'password' : field === 'username' ? 'username' : 'secret';
  await copyValue(field === 'number' ? String(value).replace(/\s/g, '') : value, kind, btn);
});

const copyTotp = safe(async (id, btn) => {
  const r = await send('totp', { id });
  await copyValue(r.code, 'totp', btn);
});

// ---------- detail ----------

function strengthBadge(password) {
  const { score } = passwordStrength(password);
  const cls = score <= 1 ? 'err' : score === 2 ? 'warn' : 'ok';
  return h('span', { class: `badge ${cls}` }, t(STRENGTH_LABELS[score]));
}

function webUrl(url) {
  const u = /^https?:\/\//i.test(url) ? url : `https://${url}`;
  try { const p = new URL(u); return p.protocol === 'https:' || p.protocol === 'http:' ? p.href : null; } catch { return null; }
}

function field(label, valueNode, ...actions) {
  return h('div', { class: 'field' },
    h('div', { class: 'field-body' }, h('div', { class: 'field-label' }, label), valueNode),
    ...actions);
}

/** A value hidden behind dots until the eye is pressed. */
function secretField(label, value, kind, extraLabel) {
  let shown = false;
  const val = h('div', { class: 'field-value mono' });
  const eye = iconButton('eye', t('দেখুন/লুকান'), () => { shown = !shown; paint(); });
  function paint() {
    val.textContent = shown ? value : '•'.repeat(Math.min(Math.max(String(value).length, 8), 16));
    eye.replaceChildren(icon(shown ? 'eyeOff' : 'eye'));
  }
  paint();
  return field(extraLabel ? h('span', { class: 'row', style: 'gap:6px' }, label, extraLabel) : label, val, eye,
    iconButton('copy', t('কপি'), (ev) => copyValue(value, kind, ev.currentTarget)));
}

const plainField = (label, value, copy = true) => value && field(label, h('div', { class: 'field-value' }, value),
  copy && iconButton('copy', t('কপি'), (ev) => copyValue(value, 'text', ev.currentTarget)));

/** A wallet seed phrase: shown only after the master password is entered again. */
function protectedField(label, id, key) {
  const slot = h('div');
  const ask = () => {
    const pw = h('input', { type: 'password', placeholder: 'Master password', 'aria-label': 'Master password', autocomplete: 'off' });
    const go = safe(async () => {
      try {
        const { value } = await send('entry:reveal', { id, field: key, password: pw.value });
        slot.replaceChildren(secretField(label, value, 'secret'));
      } catch (err) {
        if (err.code === 'LOCKED') throw err;
        toast(errorText(err), 'err', 4000);
        pw.select();
      }
    });
    pw.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); go(); } });
    slot.replaceChildren(field(label, h('div', { class: 'input-row' }, pw, h('button', { class: 'primary', onclick: go }, t('দেখুন')))));
    pw.focus();
  };
  slot.append(field(label, h('div', { class: 'field-value muted' }, t('লুকানো — দেখতে master password লাগবে')), iconButton('eye', t('দেখুন'), ask)));
  return slot;
}

function detailView(e) {
  if (!e) return go('list');
  const type = e.type || 'login';
  const fillable = S.tab.matches.some((m) => m.id === e.id);
  const groups = [];

  if (type === 'login') {
    let showUser = showUsernames();
    const userVal = h('div', { class: 'field-value' });
    const userEye = iconButton(showUser ? 'eyeOff' : 'eye', t('ইউজারনেম দেখুন/লুকান'), () => { showUser = !showUser; paintUser(); });
    const paintUser = () => { userVal.textContent = usernameText(e.username, showUser); userEye.replaceChildren(icon(showUser ? 'eyeOff' : 'eye')); };
    paintUser();
    const href = e.url ? webUrl(e.url) : null;
    groups.push([
      e.username && field(t('ইউজারনেম'), userVal, userEye, iconButton('copy', t('ইউজারনেম কপি'), (ev) => copyValue(e.username, 'username', ev.currentTarget))),
      e.password && secretField(t('পাসওয়ার্ড'), e.password, 'password', strengthBadge(e.password)),
      ...(e.passkeys || []).map((p) => field(t('Passkey'), h('div', { class: 'field-value' },
        h('span', { class: 'pk-mark' }, icon('passkey', 14)), ' ', p.userName || p.userDisplayName || p.rpId,
        h('small', { class: 'muted block' }, `${p.rpId} · ${t('তৈরি')} ${formatDate(p.createdAt)}`)))),
      e.totp && field(t('2FA কোড'), totpView(e.totp, (c) => copyValue(c, 'totp'))),
      e.url && field(t('ওয়েবসাইট'), h('div', { class: 'field-value' }, e.site || e.url,
        e.matchSubdomains && h('span', { class: 'badge', style: 'margin-left:6px' }, t('+ subdomain'))),
      href && iconButton('external', t('সাইট খুলুন'), () => { chrome.tabs.create({ url: href }); window.close(); }),
      iconButton('copy', t('ঠিকানা কপি'), (ev) => copyValue(e.url, 'text', ev.currentTarget))),
      ...(e.urls || []).map((u) => plainField(t('আরও ঠিকানা'), u)),
    ]);
  } else if (type === 'card') {
    groups.push([
      plainField(t('কার্ডে লেখা নাম'), e.cardholder),
      secretField(t('কার্ড নম্বর'), e.number, 'secret'),
      plainField(t('মেয়াদ'), e.expMonth && e.expYear ? `${e.expMonth}/${e.expYear}` : '', false),
      e.cvv && secretField('CVV', e.cvv, 'secret'),
    ]);
  } else if (type === 'identity') {
    groups.push([
      plainField(t('পুরো নাম'), e.fullName),
      plainField(t('ইমেইল'), e.email),
      plainField(t('ফোন'), e.phone),
      plainField(t('প্রতিষ্ঠান'), e.company),
      plainField(t('ঠিকানা'), [e.address1, e.address2, [e.city, e.state, e.postcode].filter(Boolean).join(', '), e.country].filter(Boolean).join('\n')),
      e.nid && secretField(t('NID নম্বর'), e.nid, 'secret'),
      plainField(t('জন্ম তারিখ'), e.birthDate, false),
      e.passport && secretField(t('পাসপোর্ট নম্বর'), e.passport, 'secret'),
      plainField(t('পাসপোর্টের মেয়াদ'), e.passportExpiry, false),
    ]);
  } else if (FIELD_TYPES[type]) {
    groups.push(FIELD_TYPES[type].fields.map((f) => {
      if (f.protect) return e.protectedSet?.[f.key] && protectedField(t(f.label), e.id, f.key);
      const v = e[f.key];
      if (f.check) return v && plainField(t(f.label), t('হ্যাঁ'), false);
      if (f.options) return plainField(t(f.label), t((f.options.find(([k]) => k === v) || [])[1] || ''), false);
      if (!v) return null;
      return f.secret ? secretField(t(f.label), v, 'secret') : plainField(t(f.label), v);
    }));
    if (type === 'wifi' && e.ssid) {
      const out = h('div');
      groups.push([h('button', { class: 'block', onclick: () => out.replaceChildren(wifiQr(e)) }, icon('qr', 16), t('যোগ দেওয়ার QR দেখান')), out]);
    }
  }
  if (e.attachments?.length) {
    groups.push(e.attachments.map((a) => field(t('ফাইল'), h('div', { class: 'field-value' }, a.name, h('small', { class: 'muted block' }, sizeLabel(a.size))),
      iconButton('download', t('ফাইলটা সেভ করুন'), safe(() => saveAttachment(e.id, a))))));
  }
  if (e.fields?.length) {
    groups.push(e.fields.map((f) => (f.hidden ? secretField(f.name || t('ফিল্ড'), f.value, 'secret') : plainField(f.name || t('ফিল্ড'), f.value))));
  }
  if (e.note) groups.push([field(t('নোট'), h('div', { class: 'field-value note' }, e.note), iconButton('copy', t('কপি'), (ev) => copyValue(e.note, type === 'note' ? 'secret' : 'text', ev.currentTarget)))]);

  const historyCount = e.passwordHistory?.length || 0;
  const star = iconButton('star', e.favorite ? t('প্রিয় থেকে সরান') : t('প্রিয়তে যোগ করুন'), safe(async () => {
    const r = await send('save', { entry: { ...S.entry, favorite: !S.entry.favorite } });
    S.entry.favorite = !S.entry.favorite;
    S.entry.updatedAt = Date.now();
    toast(S.entry.favorite ? t('প্রিয়তে যোগ হয়েছে') : t('প্রিয় থেকে সরানো হয়েছে'));
    await loadData();
    if (r.entry?.id) detailView(S.entry);
  }), `star${e.favorite ? ' on' : ''}`);

  mount(
    h('div', { class: 'bar' },
      iconButton('back', t('ফিরে যান'), () => go('list')),
      h('div', { class: 'title' }, t(TYPE_LABEL[type])),
      star,
      iconButton('edit', t('এডিট করুন'), () => go('edit'))),
    h('div', { class: 'hero' }, avatar(e, 50),
      h('div', { style: 'min-width:0' }, h('h2', {}, e.favorite && h('span', { class: 'fav' }, icon('star', 15)), displayTitle(e)),
        e.site && h('div', { class: 'site' }, e.site),
        e.tags?.length > 0 && h('div', { class: 'tags' }, ...e.tags.map((tag) => h('span', { class: 'badge' }, icon('tag', 11), tag))))),
    ...groups.map((g) => g.filter(Boolean)).filter((g) => g.length).map((g, i) => h('div', { class: 'group', style: i ? 'margin-top:10px' : null }, ...g)),
    h('div', { class: 'meta' }, icon('clock', 13), `${t('শেষ বদল')}: ${formatDate(e.updatedAt)}`,
      historyCount ? ` · ${t('আগের পাসওয়ার্ড ({n}) — এডিট করে দেখুন', { n: historyCount })}` : ''),
    fillable && h('div', { class: 'actions-col' }, h('button', { class: 'primary block', onclick: () => fill(e.id) }, icon('fill'), t('এই পেজে বসান'))),
    h('div', { class: 'actions-row' },
      h('button', { onclick: () => go('edit') }, icon('edit', 16), t('এডিট করুন')),
      h('button', { class: 'danger', onclick: safe(async () => {
        if (!confirm(t('“{name}” ট্র্যাশে পাঠাবেন? ৩০ দিনের মধ্যে ভল্ট পেজের “ট্র্যাশ” থেকে ফেরত আনা যাবে।', { name: displayTitle(e) }))) return;
        await send('delete', { id: e.id });
        toast(t('ট্র্যাশে পাঠানো হয়েছে'));
        await loadData();
        go('list');
      }) }, icon('trash', 16), t('মুছে ফেলুন'))));
}

// ---------- add / edit ----------

function editView(existing) {
  const base = S.newType === 'login' ? loginDefaults(S.tab.site, S.tab.origin) : { type: S.newType };
  const defaults = { ...base, ...(S.prefill || {}) };
  const editor = buildEditor(existing, { defaults, gen: S.gen, onCopy: copyValue, compact: true });
  const msg = h('div', { class: 'flash err', hidden: true });
  const saveBtn = h('button', { type: 'submit', class: 'primary' }, icon('check', 16), t('সেভ করুন'));

  const form = h('form', { class: 'form', autocomplete: 'off', onsubmit: async (ev) => {
    ev.preventDefault();
    saveBtn.disabled = true;
    try {
      const r = await send('save', { entry: editor.read() });
      toast(existing ? t('সেভ হয়েছে') : t('নতুন আইটেম যোগ হয়েছে'));
      await loadData();
      paintHeader('unlocked');
      await openDetail(r.entry.id);
    } catch (err) {
      saveBtn.disabled = false;
      if (err.code === 'LOCKED') return handleError(err);
      flash(msg, errorText(err), 'err', 0);
    }
  },
  // Ctrl+Enter saves from any field.
  onkeydown: (ev) => { if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); form.requestSubmit(); } } },
  editor.node,
  msg,
  h('div', { class: 'form-actions' },
    h('button', { type: 'button', onclick: () => go(existing ? 'detail' : 'list') }, t('বাতিল')),
    saveBtn));

  mount(
    h('div', { class: 'bar' },
      iconButton('back', t('ফিরে যান'), () => go(existing ? 'detail' : 'list')),
      h('div', { class: 'title' }, existing ? t('আইটেম এডিট') : t('নতুন আইটেম'))),
    form);
  editor.focus();
}

// ---------- generator ----------

const randomIndex = (n) => {
  const limit = Math.floor(0x100000000 / n) * n;
  const buf = new Uint32Array(1);
  for (;;) { crypto.getRandomValues(buf); if (buf[0] < limit) return buf[0] % n; }
};

function generatePassphrase({ words, sep, caps, number }) {
  const list = Array.from({ length: words }, () => {
    const w = WORDS[randomIndex(WORDS.length)];
    return caps ? w[0].toUpperCase() + w.slice(1) : w;
  });
  if (number) list[randomIndex(list.length)] += String(randomIndex(10));
  return list.join(sep);
}

/** Real entropy of what the generator made (not a guess from the characters). */
function generatedBits(g) {
  if (g.mode === 'phrase') return Math.round(g.words * Math.log2(WORDS.length) + (g.number ? Math.log2(10 * g.words) : 0));
  const pool = (g.lower ? 25 : 0) + (g.upper ? 24 : 0) + (g.digits ? 8 : 0) + (g.symbols ? 23 : 0);
  return Math.round(g.length * Math.log2(pool || 25));
}

const bitsScore = (bits) => (bits < 35 ? 0 : bits < 50 ? 1 : bits < 65 ? 2 : bits < 85 ? 3 : 4);

function genView() {
  const out = h('div', { class: 'gen-out', 'aria-live': 'polite' });
  const meter = h('div', { class: 'meter' }, h('span'));
  const strengthLabel = h('span');
  const bits = h('span', { class: 'bits' });
  const options = h('div', { class: 'group' });
  let current = '';
  const remember = () => { prefs.gen = S.gen; savePrefs(); };

  function regenerate() {
    const g = S.gen;
    current = g.mode === 'phrase' ? generatePassphrase(g) : generatePassword(g);
    out.replaceChildren(...[...current].map((c) => h('span', { class: /[0-9]/.test(c) ? 'd' : /[^a-zA-Z0-9]/.test(c) ? 's' : '' }, c)));
    const b = generatedBits(g);
    const score = bitsScore(b);
    meter.dataset.score = String(score);
    strengthLabel.textContent = t(STRENGTH_LABELS[score]);
    bits.textContent = t('≈ {n} bit', { n: toBn(b) });
  }

  const toggle = (key, label) => h('div', { class: 'gen-row' },
    h('label', {}, t(label), h('input', { type: 'checkbox', class: 'switch', checked: S.gen[key], onchange: (ev) => {
      S.gen[key] = ev.target.checked;
      if (S.gen.mode === 'password' && !S.gen.upper && !S.gen.lower && !S.gen.digits && !S.gen.symbols) { S.gen[key] = true; ev.target.checked = true; }
      remember();
      regenerate();
    } })));

  const slider = (key, min, max, label) => {
    const val = h('span', { class: 'len-val' }, toBn(S.gen[key]));
    return h('div', { class: 'gen-row' }, h('span', {}, t(label)),
      h('input', { type: 'range', min, max, value: S.gen[key], 'aria-label': t(label), oninput: (ev) => {
        S.gen[key] = Number(ev.target.value);
        val.textContent = toBn(S.gen[key]);
        remember();
        regenerate();
      } }), val);
  };

  function paintOptions() {
    if (S.gen.mode === 'phrase') {
      const sep = h('select', { 'aria-label': t('শব্দের মাঝে'), onchange: (ev) => { S.gen.sep = ev.target.value; remember(); regenerate(); } },
        ...[['-', '-  (dash)'], ['.', '.  (dot)'], ['_', '_  (underscore)'], [' ', t('ফাঁকা জায়গা')]].map(([v, l]) => h('option', { value: v }, l)));
      sep.value = S.gen.sep;
      options.replaceChildren(
        slider('words', 4, 16, 'শব্দ'),
        h('div', { class: 'gen-row' }, h('span', {}, t('শব্দের মাঝে')), sep),
        toggle('caps', 'প্রথম অক্ষর বড় হাতের'),
        toggle('number', 'একটা সংখ্যা যোগ করুন'));
    } else {
      options.replaceChildren(
        slider('length', 8, 64, 'দৈর্ঘ্য'),
        toggle('upper', 'বড় হাতের অক্ষর (A–Z)'),
        toggle('lower', 'ছোট হাতের অক্ষর (a–z)'),
        toggle('digits', 'সংখ্যা (0–9)'),
        toggle('symbols', 'চিহ্ন (!@#$)'));
    }
  }

  const seg = h('div', { class: 'seg', role: 'group', 'aria-label': t('ধরন') },
    ...[['password', 'পাসওয়ার্ড'], ['phrase', 'পাসফ্রেজ (শব্দ)']].map(([m, l]) => h('button', {
      type: 'button', 'aria-pressed': String(S.gen.mode === m), 'data-mode': m,
      onclick: () => {
        S.gen.mode = m;
        seg.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === m)));
        remember(); paintOptions(); regenerate();
      },
    }, t(l))));

  const copyBtn = h('button', { class: 'primary', onclick: safe(async () => {
    const secs = await copyText(current, { secret: true });
    toast(secs ? t('কপি হয়েছে · {n} সেকেন্ড পর মুছে যাবে', { n: secs }) : t('কপি হয়েছে'));
  }) }, icon('copy'), t('কপি করুন'));

  mount(
    seg,
    h('div', { class: 'gen-card' }, out,
      h('div', { class: 'gen-strength' }, meter, strengthLabel, h('span', { style: 'color:var(--faint)' }, '·'), bits)),
    h('div', { class: 'gen-actions' },
      h('button', { onclick: regenerate }, icon('refresh'), t('নতুন')),
      copyBtn),
    h('button', { class: 'ghost block', style: 'margin-top:4px;color:var(--brand)', onclick: () => {
      S.newType = 'login';
      S.prefill = { password: current };
      go('edit');
    } }, icon('plus', 16), t('এই পাসওয়ার্ড দিয়ে নতুন লগইন সেভ করুন')),
    h('div', { class: 'section-title' }, h('span', {}, t('অপশন'))),
    options,
    h('p', { class: 'hint' }, t('শর্টকাট: যেকোনো পাসওয়ার্ড ঘরে ডান-ক্লিক → “SecureVault: শক্ত পাসওয়ার্ড বানান ও বসান”, বা Alt+Shift+G।')));
  paintOptions();
  regenerate();
  copyBtn.focus();
}

// ---------- more ----------

function moreView() {
  const menu = (iconName, title, sub, onclick, cls = '') => h('button', { class: `menu-item ${cls}`, onclick },
    h('span', { class: 'mi-ico' }, icon(iconName, 17)), h('span', { class: 'grow' }, t(title), sub && h('small', {}, sub)), icon('chevron', 16));
  const settingRow = (label, control, sub) => h('div', { class: 'gen-row' }, h('span', {}, t(label), sub && h('small', { class: 'muted', style: 'display:block;font-size:12px' }, sub)), control);
  const select = (key, values, fmt) => {
    const el = h('select', { 'aria-label': key, onchange: safe(async (ev) => {
      const r = await send('setSettings', { [key]: Number(ev.target.value) });
      S.status.settings = r.settings;
      toast(t('সেভ হয়েছে'));
    }) }, ...[...new Set([...values, S.status.settings[key]])].sort((a, b) => a - b).map((v) => h('option', { value: v }, fmt(v))));
    el.value = String(S.status.settings[key]);
    return el;
  };

  const lang = h('select', { 'aria-label': t('ভাষা'), onchange: safe(async (ev) => {
    await send('setSettings', { language: ev.target.value });
    setLang(ev.target.value);
    location.reload();
  }) }, h('option', { value: 'bn' }, 'বাংলা'), h('option', { value: 'en' }, 'English'));
  lang.value = getLang();

  // Health score loads after the view is on screen, so the tab opens instantly.
  const ring = h('div', { class: 'score-ring' }, h('span', {}, '–'));
  const healthText = h('div', { class: 'health-body' }, h('b', {}, t('নিরাপত্তা পরীক্ষা')), h('span', { class: 'small muted' }, t('হিসাব করা হচ্ছে…')));
  const health = h('button', { class: 'health', onclick: () => openVaultPage('#health') }, ring, healthText, icon('chevron', 18));
  send('securitySummary').then((r) => {
    const color = r.score >= 80 ? 'var(--ok)' : r.score >= 50 ? 'var(--warn)' : 'var(--err)';
    ring.style.setProperty('--c', color);
    ring.style.setProperty('--p', String(r.score));
    ring.firstChild.textContent = toBn(r.score);
    const c = r.counts;
    const badges = [
      c.critical && h('span', { class: 'badge err' }, t('{n}টা জরুরি', { n: toBn(c.critical) })),
      c.leaked && h('span', { class: 'badge err' }, t('ফাঁস {n}', { n: toBn(c.leaked) })),
      c.weak && h('span', { class: 'badge err' }, t('দুর্বল {n}', { n: toBn(c.weak) })),
      c.reused && h('span', { class: 'badge warn' }, t('একই পাসওয়ার্ড {n}', { n: toBn(c.reused) })),
      !c.critical && c.old && h('span', { class: 'badge' }, t('পুরোনো {n}', { n: toBn(c.old) })),
    ].filter(Boolean).slice(0, 3);
    healthText.replaceChildren(h('b', {}, `${t('গ্রেড {g}', { g: r.grade })} · ${r.atRisk ? t('কিছু পাসওয়ার্ড বদলানো দরকার') : t('আপনার পাসওয়ার্ডগুলো ভালো অবস্থায় আছে')}`),
      badges.length ? h('div', { class: 'health-stats' }, ...badges) : h('span', { class: 'small muted' }, t('কোনো সমস্যা পাওয়া যায়নি')));
  }).catch(() => healthText.lastChild.replaceWith(h('span', { class: 'small muted' }, t('পুরো রিপোর্ট দেখুন'))));

  const st = S.status;
  mount(
    health,
    h('div', { class: 'stats' },
      h('div', { class: 'stat' }, h('b', {}, toBn(S.entries.length)), h('span', {}, t('আইটেম'))),
      h('div', { class: 'stat' }, h('b', {}, toBn(st.otpCount ?? 0)), h('span', {}, t('2FA অ্যাকাউন্ট'))),
      h('div', { class: 'stat' }, h('b', {}, toBn(S.entries.reduce((n, e) => n + (e.passkeys || 0), 0))), h('span', {}, t('Passkey')))),

    h('div', { class: 'section-title' }, h('span', {}, t('দ্রুত সেটিংস'))),
    h('div', { class: 'group' },
      h('div', { class: 'gen-row' }, h('label', {},
        h('span', {}, t('লিস্টে পুরো ইউজারনেম দেখান'), h('small', { class: 'muted', style: 'display:block;font-size:12px;font-weight:400' }, t('বন্ধ থাকলে দেখাবে: ra•••@gmail.com'))),
        h('input', { type: 'checkbox', class: 'switch', checked: showUsernames(), onchange: safe(async (ev) => {
          const r = await send('setSettings', { showUsernames: ev.target.checked });
          S.status.settings = r.settings;
        }) }))),
      settingRow('Auto-lock', select('autoLockMinutes', [1, 2, 5, 10, 15, 30, 60], (v) => t('{n} মিনিট', { n: toBn(v) })), t('এতক্ষণ কিছু না করলে লক হবে')),
      settingRow('Clipboard মোছা', select('clipboardSeconds', [30, 60, 120, 300], (v) => t('{n} সেকেন্ড', { n: toBn(v) }))),
      h('div', { class: 'gen-row' }, h('label', {},
        h('span', {}, t('Passkey সেভ ও ব্যবহার'), h('small', { class: 'muted', style: 'display:block;font-size:12px;font-weight:400' },
          t('{n}টা passkey সেভ করা · সাইট চাইলে SecureVault-এর উইন্ডো খুলবে', { n: toBn(S.entries.reduce((n, e) => n + (e.passkeys || 0), 0)) }))),
        h('input', { type: 'checkbox', class: 'switch', checked: S.status.settings.passkeys !== false, onchange: safe(async (ev) => {
          const r = await send('setSettings', { passkeys: ev.target.checked });
          S.status.settings = r.settings;
          toast(t('সেভ হয়েছে'));
        }) }))),
      settingRow('ভাষা / Language', lang)),

    h('div', { class: 'section-title' }, h('span', {}, t('ভল্ট'))),
    h('div', { class: 'group' },
      menu('upload', 'Import', t('Chrome, Bitwarden, LastPass, 1Password, Firefox'), () => openVaultPage('#import')),
      menu('download', 'ব্যাকআপ ও রিস্টোর', t('Encrypted ব্যাকআপ ফাইল'), () => openVaultPage('#backup')),
      menu('sync', 'Sync', st.sync?.at ? t('শেষ sync: {d}', { d: formatDate(st.sync.at) }) : t('Google Drive / OneDrive ফোল্ডার দিয়ে'), () => openVaultPage('#sync')),
      menu('settings', 'সব সেটিংস', t('PIN · Windows Hello · master password'), () => openVaultPage('#settings')),
      menu('alert', 'সাহায্য', t('প্রশ্ন-উত্তর · privacy · বাগ রিপোর্ট'), () => { chrome.tabs.create({ url: chrome.runtime.getURL('pages/help.html') }); window.close(); })),

    h('div', { class: 'group', style: 'margin-top:12px' },
      menu('lock', 'এখনই লক করুন', st.quick?.pin || st.quick?.hello ? t('PIN / Windows Hello দিয়ে আবার খোলা যাবে') : null, safe(async () => { await send('lock'); await render(); })),
      (st.quick?.pin || st.quick?.hello) && menu('lock', 'পুরোপুরি লক করুন', t('এরপর master password লাগবে'), safe(async () => { await send('lock', { full: true }); await render(); }), 'danger-item'),
      menu('lock', 'প্যানিক লক', t('সব লক, clipboard মোছা, SecureVault-এর সব উইন্ডো বন্ধ'), safe(async () => { await send('panicLock'); window.close(); }), 'danger-item')),

    h('div', { class: 'section-title' }, h('span', {}, t('কীবোর্ড শর্টকাট'))),
    h('div', { class: 'group' }, h('div', { class: 'keys' },
      h('span', { class: 'kbd' }, '/'), h('span', {}, t('খুঁজুন')),
      h('span', { class: 'kbd' }, '↑ ↓ Enter'), h('span', {}, t('লিস্টে চলা ও খোলা')),
      h('span', { class: 'kbd' }, 'C · U · F'), h('span', {}, t('বাছাই করা আইটেমের পাসওয়ার্ড কপি · ইউজারনেম কপি · পেজে বসান')),
      h('span', { class: 'kbd' }, 'Alt+1…4'), h('span', {}, t('ট্যাব বদলান')),
      h('span', { class: 'kbd' }, 'Ctrl+Enter'), h('span', {}, t('এডিটরে সেভ')),
      h('span', { class: 'kbd' }, 'Esc'), h('span', {}, t('ফিরে যান')),
      h('span', { class: 'kbd' }, 'Ctrl+Shift+L'), h('span', {}, t('সাইটে লগইন বসান')))));
}

// ---------- start ----------

document.addEventListener('keydown', (ev) => {
  const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
  if (ev.altKey && !ev.ctrlKey && /^[1-4]$/.test(ev.key) && !$('#tabbar').hidden) {
    ev.preventDefault();
    S.entry = null;
    go(['list', 'otp', 'gen', 'more'][Number(ev.key) - 1]);
    return;
  }
  if (ev.key === '/' && (S.view === 'list' || S.view === 'otp') && !typing) {
    ev.preventDefault();
    main.querySelector('.search input, .otp-search input')?.focus();
  }
  if (ev.key === 'Escape' && (S.view === 'detail' || S.view === 'edit')) {
    ev.preventDefault();
    go(S.view === 'edit' && S.entry ? 'detail' : 'list');
  }
});

(async () => {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    S.tabId = tab?.id ?? null;
    await render();
  } catch (e) {
    handleError(e);
  }
})();
