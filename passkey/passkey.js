// SecureVault's passkey window: a site asked to create or use a passkey, and the user
// decides here. This is an extension window, so the website cannot draw over it or click
// in it for the user (the clickjacking that page-drawn prompts are open to).
import { send, h, $, icon, errorText, flash, bindReveal, formatDate, t, translateDom, setLang } from '../lib/ui.js';
import { installErrorLog } from '../lib/errorlog.js';

installErrorLog('passkey');

const key = location.hash.slice(1);
const main = $('#main');
let view = null;
let busy = false;

document.querySelectorAll('[data-icon]').forEach((s) => s.replaceWith(icon(s.dataset.icon, 17)));

function mount(...nodes) {
  main.replaceChildren(...nodes.filter(Boolean));
}

function siteBlock(heading) {
  const name = view.rpName && view.rpName.toLowerCase() !== view.rpId ? view.rpName : '';
  return h('div', { class: 'pk-site' },
    h('span', { class: 'pk-site-icon' }, icon('passkey', 24)),
    h('div', { style: 'min-width:0' },
      h('h1', {}, heading),
      h('div', { class: 'pk-host' }, name ? `${name} · ${view.rpId}` : view.rpId)));
}

async function act(type, payload = {}) {
  if (busy) return null;
  busy = true;
  try {
    return await send(type, { key, ...payload });
  } finally {
    busy = false;
  }
}

/** Ask the service worker to finish, then show the result for a moment (the window closes itself). */
async function finish(type, payload, doneText) {
  const msg = $('#pkMsg');
  try {
    const r = await act(type, payload);
    if (!r) return;
    if (doneText) {
      mount(h('div', { class: 'pk-done' }, h('span', { class: 'pk-site-icon' }, icon('check', 28)), h('h2', {}, doneText(r))));
    }
    setTimeout(() => window.close(), 700);
  } catch (e) {
    if (e.code === 'LOCKED') { await load(); return; }
    if (msg) flash(msg, errorText(e), 'err', 0);
    else gone(e);
  }
}

function gone(e) {
  mount(h('div', { class: 'pk-done' },
    h('span', { class: 'pk-site-icon' }, icon('alert', 26)),
    h('h2', {}, e?.code === 'PASSKEY_GONE' ? t('এই অনুরোধ আর খোলা নেই') : t('কিছু একটা ঠিকমতো হয়নি')),
    h('p', { class: 'muted' }, e?.code === 'PASSKEY_GONE' ? t('সাইটটা বন্ধ হয়েছে বা সময় শেষ। সাইটে আবার চেষ্টা করুন।') : errorText(e)),
    h('button', { onclick: () => window.close() }, t('বন্ধ করুন'))));
}

// ---------- locked ----------

function unlockView({ forceMaster = false } = {}) {
  const quick = view.quick || {};
  const usePin = quick.available && quick.pin && !forceMaster;
  const input = h('input', {
    type: 'password', autocomplete: 'off', placeholder: usePin ? 'PIN' : 'Master password',
    'aria-label': usePin ? 'PIN' : 'Master password', inputmode: usePin ? 'numeric' : null,
  });
  const reveal = h('button', { type: 'button', class: 'icon-btn reveal', title: t('দেখুন'), 'aria-label': t('দেখুন') });
  bindReveal(reveal, input);
  const msg = h('div', { class: 'flash err', id: 'pkMsg', hidden: true });
  const btn = h('button', { type: 'submit', class: 'primary block' }, icon('lock', 17), t('Unlock করুন'));
  const form = h('form', {
    autocomplete: 'off',
    onsubmit: async (ev) => {
      ev.preventDefault();
      if (!input.value) { input.focus(); return; }
      btn.disabled = true;
      try {
        await send(usePin ? 'unlockPin' : 'unlock', usePin ? { pin: input.value } : { password: input.value });
        input.value = '';
        await load();
      } catch (e) {
        if (e.code === 'QUICK_LOCKED_OUT' || e.code === 'QUICK_UNAVAILABLE') { view.quick = { available: false }; unlockView({ forceMaster: true }); return; }
        flash(msg, errorText(e), 'err', 0);
        input.select();
        btn.disabled = false;
      }
    },
  }, h('div', { class: 'pw-wrap' }, input, reveal), msg, btn);

  mount(
    siteBlock(view.kind === 'create' ? t('Passkey সেভ করতে vault খুলুন') : t('Passkey দিয়ে ঢুকতে vault খুলুন')),
    h('div', { class: 'pk-unlock' }, form,
      usePin && h('button', { class: 'link-btn', onclick: () => unlockView({ forceMaster: true }) }, t('Master password দিয়ে খুলুন')),
      !usePin && quick.available && quick.pin && h('button', { class: 'link-btn', onclick: () => unlockView() }, t('PIN দিয়ে খুলুন'))),
    actions(null));
  input.focus();
}

// ---------- the two secondary buttons, shared by every view ----------

function actions(primary) {
  return h('div', { class: 'pk-actions' },
    primary,
    h('div', { class: 'pk-secondary' },
      h('button', { type: 'button', onclick: () => finish('pk:fallback', {}), title: t('ফোন, security key বা ব্রাউজারের নিজের passkey') }, t('অন্য ডিভাইস')),
      h('button', { type: 'button', onclick: () => finish('pk:cancel', {}) }, t('বাতিল'))));
}

// ---------- create ----------

function createView() {
  const u = view.user || {};
  if (view.excluded) {
    mount(
      siteBlock(t('এই অ্যাকাউন্টের passkey আগে থেকেই আছে')),
      h('p', { class: 'pk-warn' }, t('{site}-এর এই অ্যাকাউন্টের একটা passkey SecureVault-এ আগেই সেভ করা আছে। নতুন বানানোর দরকার নেই।', { site: view.rpId })),
      h('div', { class: 'flash err', id: 'pkMsg', hidden: true }),
      actions(h('button', { class: 'primary block', onclick: () => finish('pk:approve', {}) }, t('ঠিক আছে'))));
    return;
  }

  // Where to keep it: a login already saved for this site, or a new item.
  const options = [...(view.targets || []).map((x) => ({ value: x.id, title: x.title, sub: x.username || t('(ইউজারনেম নেই)') })),
    { value: 'new', title: t('নতুন আইটেম হিসেবে'), sub: view.rpName || view.rpId }];
  const match = (view.targets || []).find((x) => x.username && x.username === u.name);
  let chosen = match ? match.id : 'new';
  const list = h('div', { class: 'pk-choices', role: 'radiogroup', 'aria-label': t('কোথায় রাখবেন') });
  const paint = () => {
    list.replaceChildren(...options.map((o) => h('button', {
      type: 'button', class: 'pk-choice', role: 'radio', 'aria-checked': String(o.value === chosen),
      onclick: () => { chosen = o.value; paint(); },
    }, h('span', { class: 'pk-radio' }), h('span', { class: 'pk-who' }, h('b', {}, o.title), h('span', {}, o.sub)))));
  };
  paint();

  mount(
    siteBlock(t('এই সাইটের জন্য passkey সেভ করবেন?')),
    h('div', { class: 'pk-account' }, h('b', {}, u.name || u.displayName || t('(ইউজারনেম নেই)')),
      u.displayName && u.displayName !== u.name && h('span', {}, u.displayName)),
    options.length > 1 && h('label', {}, t('কোথায় রাখবেন')),
    options.length > 1 && list,
    view.replaces && h('p', { class: 'pk-warn' }, t('এই অ্যাকাউন্টের আগের passkey-টা নতুনটা দিয়ে বদলে যাবে।')),
    h('p', { class: 'pk-note' }, icon('lock', 14), t('গোপন key আপনার vault-এ encrypted থাকবে; সাইট শুধু public key পায়।')),
    h('div', { class: 'flash err', id: 'pkMsg', hidden: true }),
    actions(h('button', {
      class: 'primary block', id: 'pkGo',
      onclick: () => finish('pk:approve', { target: chosen }, (r) => t('Passkey সেভ হয়েছে · {name}', { name: r.title || view.rpId })),
    }, icon('passkey', 17), t('সেভ করুন'))));
  $('#pkGo').focus();
}

// ---------- get ----------

function getView() {
  const choices = view.choices || [];
  if (!choices.length) {
    mount(siteBlock(t('এই সাইটের কোনো passkey পাওয়া যায়নি')),
      h('p', { class: 'muted' }, t('SecureVault-এ {site}-এর কোনো passkey নেই। অন্য ডিভাইস ব্যবহার করুন।', { site: view.rpId })),
      actions(null));
    return;
  }
  let chosen = choices[0].credentialId;
  const list = h('div', { class: 'pk-choices', role: 'radiogroup', 'aria-label': t('অ্যাকাউন্ট') });
  const paint = () => {
    list.replaceChildren(...choices.map((c) => h('button', {
      type: 'button', class: 'pk-choice', role: 'radio', 'aria-checked': String(c.credentialId === chosen),
      onclick: () => { chosen = c.credentialId; paint(); },
      ondblclick: () => { chosen = c.credentialId; go(); },
    }, h('span', { class: 'pk-radio' }), h('span', { class: 'pk-who' },
      h('b', {}, c.userName || c.displayName || c.title),
      h('span', {}, [c.title, c.createdAt && t('সেভ {d}', { d: formatDate(c.createdAt) })].filter(Boolean).join(' · '))))));
  };
  const go = () => finish('pk:approve', { credentialId: chosen }, () => t('সাইন-ইন হচ্ছে…'));
  paint();
  mount(
    siteBlock(choices.length > 1 ? t('কোন অ্যাকাউন্টে ঢুকবেন?') : t('Passkey দিয়ে সাইন-ইন করবেন?')),
    list,
    h('p', { class: 'pk-note' }, icon('shield', 14), t('শুধু {site}-এর জন্য সেভ করা passkey এখানে দেখায়।', { site: view.rpId })),
    h('div', { class: 'flash err', id: 'pkMsg', hidden: true }),
    actions(h('button', { class: 'primary block', id: 'pkGo', onclick: go }, icon('passkey', 17), t('সাইন-ইন করুন'))));
  $('#pkGo').focus();
}

// ---------- start ----------

async function load() {
  try {
    view = await send('pk:view', { key });
  } catch (e) {
    gone(e);
    return;
  }
  if (view.settings?.language) setLang(view.settings.language);
  translateDom(document.body);
  $('#kind').textContent = view.kind === 'create' ? t('নতুন passkey') : t('Passkey দিয়ে সাইন-ইন');
  document.title = `SecureVault · ${view.rpId}`;
  if (!view.unlocked) unlockView();
  else if (view.kind === 'create') createView();
  else getView();
}

document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape') finish('pk:cancel', {});
});

load();
