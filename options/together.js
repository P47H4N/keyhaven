// v0.7 "Together" on the vault page: emergency access, sharing one item, family vaults.
// The service worker does all crypto; this module draws the UI and reads/writes the
// family files (File System Access handles kept in IndexedDB, like folder sync).

import { send, h, $, show, icon, toast, flash, t, formatDate, errorText, displayTitle, locale } from '../lib/ui.js';

let ctx = null; // { idbGet, idbSet, askPassword, loadEntries, handleError, downloadJson, checkNewPassword, render, flashEl }
let families = [];
let me = null;
const famState = new Map(); // id → { members, last: { ok, at, message, needsClick } }
let famBusy = false;

const FAMILY_TYPES = [{ description: 'SecureVault family', accept: { 'application/json': ['.svfamily'] } }];
const fsSupported = () => typeof window.showSaveFilePicker === 'function' && typeof indexedDB !== 'undefined';
const handleKey = (id) => `family:${id}`;
const err = (code) => Object.assign(new Error(code), { code });

export function mountTogether(context) {
  ctx = context;
  $('#emCreate').addEventListener('click', createEmergencyCodes);
  $('#emRemove').addEventListener('click', removeEmergency);
  $('#meForm').addEventListener('submit', saveName);
  $('#famCreate').addEventListener('click', createFamily);
  $('#famJoin').addEventListener('click', joinFamily);
  $('#shareOpenForm').addEventListener('submit', openSharedItem);
  $('#shareFile').addEventListener('change', async (ev) => {
    const f = ev.target.files[0];
    if (f) $('#shareText').value = (await f.text()).trim();
  });
  bindEmergencyUnlock();
}

// ---------- page ----------

export async function renderTogether() {
  await Promise.all([renderEmergency(), renderFamilies()]);
}

// ---------- emergency access ----------

async function renderEmergency() {
  const st = await send('emergency:status');
  const box = $('#emStatus');
  if (st.enabled) {
    box.replaceChildren(h('p', { class: 'flash ok' }, icon('check', 15), ' ',
      t('চালু আছে: {k} জনের কোড একসাথে লাগবে, মোট {n}টা কোড দেওয়া হয়েছে ({d})।', { k: st.threshold, n: st.total, d: formatDate(st.createdAt) })));
  } else {
    box.replaceChildren(h('p', { class: 'muted' }, t('এখনো চালু করা হয়নি।')));
  }
  $('#emCreate').lastChild.textContent = st.enabled ? t('নতুন কোড বানান') : t('জরুরি কোড বানান');
  show($('#emRemove'), st.enabled);
}

async function createEmergencyCodes() {
  const total = Number($('#emTotal').value);
  const threshold = Number($('#emThreshold').value);
  if (threshold > total) return toast(t('যত জনের কোড লাগবে, তা মোট কোডের চেয়ে বেশি হতে পারে না।'), 'err');
  const st = await send('emergency:status');
  if (st.enabled && !confirm(t('নতুন কোড বানালে আগের সব কোড আর কাজ করবে না। চালিয়ে যাবেন?'))) return;
  const password = await ctx.askPassword(t('Master password দিন'), t('জরুরি কোড বানাতে আপনার master password আবার লাগবে।'));
  if (password == null) return;
  try {
    const r = await send('emergency:create', { password, threshold, total });
    showCodes(r.codes, r.info);
    renderEmergency();
  } catch (e) { ctx.handleError(e); }
}

async function removeEmergency() {
  if (!confirm(t('জরুরি অ্যাক্সেস বন্ধ করবেন? দেওয়া সব কোড অকেজো হয়ে যাবে।'))) return;
  const password = await ctx.askPassword(t('Master password দিন'), t('জরুরি অ্যাক্সেস বন্ধ করতে আপনার master password আবার লাগবে।'));
  if (password == null) return;
  try {
    await send('emergency:remove', { password });
    toast(t('জরুরি অ্যাক্সেস বন্ধ হয়েছে'));
    $('#emCodes').replaceChildren();
    renderEmergency();
  } catch (e) { ctx.handleError(e); }
}

/** The codes are shown once: one card per person, each printable on its own. */
function showCodes(codes, info) {
  const sheet = (code, i) => h('div', { class: 'card stack em-code' },
    h('h3', {}, t('কোড {i} / {n}', { i: i + 1, n: codes.length })),
    h('p', { class: 'mono em-code-text' }, code),
    h('div', { class: 'row wrap' },
      h('button', { type: 'button', onclick: () => printCodes([code], info, i) }, icon('note'), t('শুধু এটা প্রিন্ট করুন')),
      h('button', { type: 'button', onclick: () => { navigator.clipboard.writeText(code); toast(t('কপি হয়েছে')); } }, icon('copy'), t('কপি'))));
  $('#emCodes').replaceChildren(
    h('p', { class: 'flash warn' }, t('এই কোডগুলো শুধু এখনই দেখা যাবে। প্রতিটা আলাদা মানুষকে দিন (প্রিন্ট করে বা হাতে লিখে)। কাউকে একটার বেশি দেবেন না।')),
    ...codes.map(sheet),
    h('div', {}, h('button', { type: 'button', class: 'primary', onclick: () => printCodes(codes, info) }, icon('note'), t('সব কোড প্রিন্ট করুন (প্রতি পাতায় একটা)'))),
    h('div', {}, h('button', { type: 'button', onclick: () => $('#emCodes').replaceChildren() }, t('লুকান'))));
}

function printCodes(codes, info, offset = 0) {
  const kit = h('div', { id: 'printKit' }, ...codes.map((code, i) => h('div', { class: 'kit-page' },
    h('h1', {}, t('SecureVault জরুরি কোড')),
    h('p', {}, t('কোড {i} / {n}', { i: offset + i + 1, n: info.total })),
    h('p', { class: 'kit-warn' }, t('এটা কাউকে দেখাবেন না। ভল্টের মালিক বিপদে পড়লে (অসুস্থ, বা master password হারালে) মোট {k}টা কোড একসাথে লাগবে, আর লাগবে তাঁর কম্পিউটার বা ব্যাকআপ ফাইল।', { k: info.threshold })),
    h('p', { class: 'kit-code' }, code),
    h('h2', {}, t('কীভাবে ব্যবহার করবেন')),
    h('ol', {},
      h('li', {}, t('ভল্টের মালিকের কম্পিউটারে SecureVault-এর লক পেজ খুলুন (অথবা অন্য কম্পিউটারে SecureVault ইনস্টল করে ব্যাকআপ ফাইল দিয়ে শুরু করুন)।')),
      h('li', {}, t('“জরুরি কোড দিয়ে খুলুন” চাপুন।')),
      h('li', {}, t('{k} জনের কোড লিখুন, তারপর নতুন master password দিন।', { k: info.threshold }))),
    h('p', {}, `${t('তৈরি')}: ${formatDate(info.createdAt)}`))));
  document.body.append(kit);
  const cleanup = () => { kit.remove(); window.removeEventListener('afterprint', cleanup); };
  window.addEventListener('afterprint', cleanup);
  window.print();
  setTimeout(cleanup, 60000);
}

// Lock page: "Open with emergency codes".
function bindEmergencyUnlock() {
  $('#toEmergency').addEventListener('click', (ev) => {
    ev.preventDefault();
    location.hash = '#emergency';
    ctx.render();
  });
  $('#emBack').addEventListener('click', () => { location.hash = ''; ctx.render(); });
  $('#emAddCode').addEventListener('click', () => addCodeInput());
  $('#emergencyForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const problem = ctx.checkNewPassword($('#emPw').value, $('#emPw2').value);
    if (problem) return flash(ctx.flashEl, problem, 'err', 0);
    const btn = $('#emUnlockBtn');
    btn.disabled = true;
    try {
      await send('emergency:recover', { codes: codeValues(), newPassword: $('#emPw').value });
      ['#emPw', '#emPw2'].forEach((s) => { $(s).value = ''; });
      $('#emCodeInputs').replaceChildren();
      location.hash = '';
      toast(t('Vault খোলা হয়েছে, নতুন master password সেট হয়েছে। ব্যবহার করা কোডগুলো এখন অকেজো, নতুন কোড বানান।'), 'ok', 6000);
      await ctx.render();
    } catch (e) {
      ctx.handleError(e);
    } finally {
      btn.disabled = false;
    }
  });
}

const codeValues = () => [...document.querySelectorAll('#emCodeInputs input')].map((i) => i.value);

function addCodeInput() {
  const n = document.querySelectorAll('#emCodeInputs input').length;
  if (n >= 10) return;
  const input = h('input', { type: 'text', class: 'mono', spellcheck: 'false', autocapitalize: 'characters', placeholder: 'SVE-XXXX-XXXX-…', 'aria-label': t('কোড {i}', { i: n + 1 }) });
  input.addEventListener('input', checkTypedCodes);
  $('#emCodeInputs').append(input);
}

let checkTimer = null;
function checkTypedCodes() {
  clearTimeout(checkTimer);
  checkTimer = setTimeout(async () => {
    try {
      const r = await send('emergency:check', { codes: codeValues() });
      const inputs = [...document.querySelectorAll('#emCodeInputs input')];
      inputs.forEach((i) => i.classList.remove('bad'));
      for (const p of r.problems) inputs[p.index]?.classList.add('bad');
      $('#emProgress').textContent = r.problems.length
        ? errorText({ code: r.problems[0].code })
        : t('{have} / {need}টা সঠিক কোড', { have: r.have, need: r.need });
      $('#emProgress').className = `small ${r.problems.length ? 'warn-text' : r.have >= r.need ? 'ok-text' : 'muted'}`;
    } catch (e) {
      $('#emProgress').textContent = errorText(e);
    }
  }, 250);
}

/** Called by the lock page render when the hash is #emergency. */
export async function showEmergencyUnlock(on) {
  show($('#emergencyForm'), on);
  if (!on) return;
  const st = await send('emergency:status');
  show($('#emOff'), !st.enabled);
  show($('#emOn'), st.enabled);
  if (st.enabled && !document.querySelectorAll('#emCodeInputs input').length) {
    for (let i = 0; i < st.threshold; i++) addCodeInput();
    $('#emNeed').textContent = t('{k} জনের কোড লাগবে (মোট {n}টা দেওয়া হয়েছিল)।', { k: st.threshold, n: st.total });
  }
  document.querySelector('#emCodeInputs input')?.focus();
}

// ---------- identity ----------

async function saveName(ev) {
  ev.preventDefault();
  try {
    const r = await send('family:setName', { name: $('#meName').value });
    me = r.me;
    toast(t('সেভ হয়েছে'));
    renderFamilies();
  } catch (e) { ctx.handleError(e); }
}

function paintMe() {
  $('#meName').value = me?.name || '';
  show($('#meInvite'), !!me);
  if (!me) return;
  $('#meCode').value = me.invite;
  $('#meWords').replaceChildren(...me.words.map((w) => h('span', { class: 'badge tag' }, w)));
}

// ---------- families ----------

export async function renderFamilies() {
  try {
    const r = await send('family:list');
    me = r.me;
    families = r.families.filter((f) => !f.removed);
  } catch (e) { return ctx.handleError(e); }
  paintMe();
  show($('#famNeedName'), !me);
  $('#famCreate').disabled = !me || !fsSupported();
  $('#famJoin').disabled = !me || !fsSupported();
  show($('#famUnsupported'), !fsSupported());
  const list = $('#famList');
  if (!families.length) {
    list.replaceChildren(h('p', { class: 'muted' }, t('এখনো কোনো পরিবার-ভল্ট নেই।')));
    return;
  }
  const cards = [];
  for (const f of families) cards.push(await familyCard(f));
  list.replaceChildren(...cards);
}

async function familyCard(f) {
  const handle = fsSupported() ? await ctx.idbGet(handleKey(f.id)) : null;
  const st = famState.get(f.id) || {};
  const members = st.members || [];
  const status = st.last
    ? st.last.needsClick
      ? h('p', { class: 'flash warn' }, t('ব্রাউজার আবার ফাইলটা খোলার অনুমতি চাইছে — “এখনই sync করুন” চাপুন।'))
      : h('p', { class: `flash ${st.last.ok ? 'ok' : 'err'}` }, `${st.last.message || ''} (${new Date(st.last.at).toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' })})`)
    : '';
  const isOwner = f.role === 'owner';
  return h('div', { class: 'card stack' },
    h('div', { class: 'row wrap', style: 'justify-content:space-between;align-items:center' },
      h('h3', { style: 'margin:0' }, icon('user', 16), ' ', f.name, ' ',
        h('span', { class: 'badge tag' }, t('{n}টা আইটেম', { n: f.count }))),
      h('span', { class: 'small muted' }, isOwner ? t('আপনি বানিয়েছেন') : t('সদস্য'))),
    handle
      ? h('p', { class: 'small' }, t('ফাইল'), ': ', h('span', { class: 'mono' }, handle.name))
      : h('p', { class: 'flash warn' }, t('এই কম্পিউটারে ফাইলটা এখনো বাছা হয়নি। শেয়ার করা ফোল্ডার থেকে .svfamily ফাইলটা বাছুন।')),
    status,
    members.length ? h('div', { class: 'stack', style: 'gap:6px' },
      h('div', { class: 'small muted' }, t('সদস্যরা')),
      ...members.map((m) => h('div', { class: 'row wrap', style: 'align-items:center;gap:8px' },
        h('b', {}, m.name), h('span', { class: 'small muted' }, m.role === 'owner' ? t('মালিক') : t('সদস্য')),
        h('span', { class: 'small mono muted' }, m.words.join(' ')),
        me && m.id !== me.id && h('button', { type: 'button', class: 'danger small-btn', onclick: () => removeFamilyMember(f, m) }, t('বাদ দিন'))))) : '',
    h('div', { class: 'row wrap' },
      handle
        ? h('button', { type: 'button', class: 'primary', disabled: famBusy, onclick: () => syncFamily(f.id, { interactive: true }) }, icon('refresh'), t('এখনই sync করুন'))
        : h('button', { type: 'button', class: 'primary', onclick: () => linkFamilyFile(f) }, icon('upload'), t('ফাইল বাছুন')),
      handle && h('button', { type: 'button', onclick: () => addFamilyMember(f) }, icon('plus'), t('সদস্য যোগ করুন')),
      h('button', { type: 'button', class: 'danger', onclick: () => leaveFamily(f) }, t('পরিবার ছেড়ে দিন'))));
}

async function readJsonFile(handle) {
  const text = await (await handle.getFile()).text();
  if (!text.trim()) return null;
  try { return JSON.parse(text); } catch { throw err('FAMILY_FORMAT'); }
}
async function writeJsonFile(handle, obj) {
  const w = await handle.createWritable();
  await w.write(JSON.stringify(obj));
  await w.close();
}

async function permitted(handle, interactive) {
  let perm = await handle.queryPermission({ mode: 'readwrite' });
  if (perm !== 'granted' && interactive) perm = await handle.requestPermission({ mode: 'readwrite' });
  return perm === 'granted';
}

/** Read the family file, merge in the service worker, write back if needed. */
export async function syncFamily(id, { interactive = false } = {}) {
  const handle = fsSupported() ? await ctx.idbGet(handleKey(id)) : null;
  if (!handle) return null;
  const st = famState.get(id) || {};
  famState.set(id, st);
  try {
    if (!(await permitted(handle, interactive))) { st.last = { ok: false, at: Date.now(), needsClick: true }; return null; }
    const file = await readJsonFile(handle);
    if (!file) throw err('FAMILY_FORMAT');
    const r = await send('family:merge', { id, file });
    if (r.removed) {
      await ctx.idbSet(handleKey(id), undefined);
      famState.delete(id);
      toast(t('আপনাকে এই পরিবার-ভল্ট থেকে বাদ দেওয়া হয়েছে। এর {n}টা আইটেম ট্র্যাশে গেছে।', { n: r.dropped || 0 }), 'err', 6000);
      await ctx.loadEntries();
      return r;
    }
    if (r.file) await writeJsonFile(handle, r.file);
    st.members = r.members;
    st.last = { ok: true, at: Date.now(), message: r.localChanged ? t('পরিবারের বদলগুলো আনা হয়েছে।') : t('সব মিলে আছে।') };
    if (r.localChanged) await ctx.loadEntries();
    return { ...r, file: r.file || file };
  } catch (e) {
    st.last = { ok: false, at: Date.now(), message: errorText(e) };
    if (e.code === 'LOCKED') ctx.handleError(e);
    return null;
  }
}

/** All linked family files (called with the folder sync: on open, on changes, every minute). */
export async function syncAllFamilies() {
  if (famBusy || !fsSupported()) return;
  famBusy = true;
  try {
    const { families: all } = await send('family:list');
    for (const f of all.filter((x) => !x.removed)) await syncFamily(f.id);
  } catch { /* locked: the next round tries again */ } finally {
    famBusy = false;
    if (location.hash === '#family') renderFamilies();
  }
}

async function createFamily() {
  const name = prompt(t('পরিবার-ভল্টের নাম (যেমন “বাসা” বা “অফিস”)'), t('পরিবার'));
  if (!name?.trim()) return;
  try {
    alert(t('এবার একটা শেয়ার করা ফোল্ডারে (যেমন পরিবারের সাথে শেয়ার করা Google Drive ফোল্ডার) ফাইলটা রাখুন।'));
    const handle = await window.showSaveFilePicker({ suggestedName: `${name.trim()}.svfamily`, types: FAMILY_TYPES });
    if ((await handle.requestPermission({ mode: 'readwrite' })) !== 'granted') throw err('SYNC_PERMISSION');
    const r = await send('family:create', { name: name.trim() });
    await writeJsonFile(handle, r.file);
    await ctx.idbSet(handleKey(r.file.id), handle);
    await syncFamily(r.file.id, { interactive: true });
    toast(t('পরিবার-ভল্ট তৈরি হয়েছে'));
    renderFamilies();
  } catch (e) {
    if (e?.name !== 'AbortError') ctx.handleError(e);
  }
}

async function joinFamily() {
  try {
    const [handle] = await window.showOpenFilePicker({ types: FAMILY_TYPES, multiple: false });
    if ((await handle.requestPermission({ mode: 'readwrite' })) !== 'granted') throw err('SYNC_PERMISSION');
    const file = await readJsonFile(handle);
    const r = await send('family:join', { file });
    await ctx.idbSet(handleKey(file.id), handle);
    if (r.file) await writeJsonFile(handle, r.file);
    famState.set(file.id, { members: r.members, last: { ok: true, at: Date.now(), message: t('যোগ দেওয়া হয়েছে।') } });
    toast(t('“{name}”-এ যোগ দিয়েছেন · {n}টা আইটেম', { name: file.name, n: r.family?.count || 0 }), 'ok', 4000);
    await ctx.loadEntries();
    renderFamilies();
  } catch (e) {
    if (e?.name !== 'AbortError') ctx.handleError(e);
  }
}

async function linkFamilyFile(f) {
  try {
    const [handle] = await window.showOpenFilePicker({ types: FAMILY_TYPES, multiple: false });
    if ((await handle.requestPermission({ mode: 'readwrite' })) !== 'granted') throw err('SYNC_PERMISSION');
    const file = await readJsonFile(handle);
    if (file?.id !== f.id) throw err('FAMILY_OTHER');
    await ctx.idbSet(handleKey(f.id), handle);
    await syncFamily(f.id, { interactive: true });
    renderFamilies();
  } catch (e) {
    if (e?.name !== 'AbortError') ctx.handleError(e);
  }
}

/** Sync first (so the key is current), change the file in the service worker, write it. */
async function changeFamilyFile(f, type, payload) {
  const handle = await ctx.idbGet(handleKey(f.id));
  if (!handle || !(await permitted(handle, true))) throw err('SYNC_PERMISSION');
  const synced = await syncFamily(f.id, { interactive: true });
  if (!synced || synced.removed) throw err('FAMILY_FORMAT');
  const r = await send(type, { id: f.id, file: synced.file, ...payload });
  await writeJsonFile(handle, r.file);
  famState.set(f.id, { ...(famState.get(f.id) || {}), members: r.members });
  return r;
}

async function addFamilyMember(f) {
  const code = prompt(t('নতুন সদস্যের SecureVault-এর “পরিবার ও শেয়ার” পেজ থেকে তাঁর আমন্ত্রণ কোড (SVID1:…) এখানে পেস্ট করুন।'));
  if (!code?.trim()) return;
  try {
    const p = await send('family:invitePreview', { code });
    const ok = confirm(t('“{name}”-কে যোগ করবেন?\n\nফোনে বা সামনাসামনি তাঁকে তাঁর পেজের ৬টা শব্দ পড়তে বলুন। এগুলোর সাথে হুবহু মিলতে হবে:\n\n{words}\n\nনা মিললে যোগ করবেন না — কেউ কোড বদলে দিয়ে থাকতে পারে।', { name: p.name, words: p.words.join('  ') }));
    if (!ok) return;
    await changeFamilyFile(f, 'family:addMember', { code });
    toast(t('“{name}” যোগ হয়েছেন। এখন ফোল্ডারটা তাঁর সাথে শেয়ার করুন, তারপর তিনি “ফাইল থেকে যোগ দিন” চাপবেন।', { name: p.name }), 'ok', 7000);
    renderFamilies();
  } catch (e) { ctx.handleError(e); }
}

async function removeFamilyMember(f, m) {
  if (!confirm(t('“{name}”-কে বাদ দেবেন? পরিবারের নতুন চাবি তৈরি হবে, তিনি এরপরের কোনো বদল আর দেখতে পাবেন না। তবে আগে যা দেখেছেন তা তাঁর কাছে থেকে যেতে পারে, তাই দরকারি পাসওয়ার্ডগুলো বদলে নিন।', { name: m.name }))) return;
  try {
    await changeFamilyFile(f, 'family:removeMember', { memberId: m.id });
    toast(t('“{name}”-কে বাদ দেওয়া হয়েছে', { name: m.name }));
    renderFamilies();
  } catch (e) { ctx.handleError(e); }
}

async function leaveFamily(f) {
  if (!confirm(t('“{name}” ছেড়ে দেবেন? এর {n}টা আইটেম এই ভল্ট থেকে সরে ট্র্যাশে যাবে। পরিবারের বাকিদের কাছে সেগুলো থাকবে।', { name: f.name, n: f.count }))) return;
  try {
    const handle = await ctx.idbGet(handleKey(f.id));
    let file = null;
    if (handle && (await permitted(handle, true))) file = (await syncFamily(f.id, { interactive: true }))?.file || null;
    const r = await send('family:leave', { id: f.id, file });
    if (r.file && handle) await writeJsonFile(handle, r.file);
    await ctx.idbSet(handleKey(f.id), undefined);
    famState.delete(f.id);
    toast(t('পরিবার ছেড়ে দিয়েছেন'));
    await ctx.loadEntries();
    renderFamilies();
  } catch (e) { ctx.handleError(e); }
}

/** For the editor: where the item lives. */
export async function familyChoices() {
  try {
    const r = await send('family:list');
    return r.families.filter((f) => !f.removed);
  } catch { return []; }
}

// ---------- sharing one item ----------

export async function shareItem(entryId) {
  const dlg = $('#shareDialog');
  $('#shareResult').replaceChildren();
  $('#shareMake').disabled = false;
  dlg.showModal();
  $('#shareMake').onclick = async () => {
    try {
      $('#shareMake').disabled = true;
      const r = await send('share:create', { id: entryId, expiresDays: Number($('#shareExpiry').value) });
      const name = `${(r.title || 'item').replace(/[^\wঀ-৿ -]+/g, '').trim() || 'item'}.svshare`;
      $('#shareResult').replaceChildren(
        h('p', {}, t('১. এই লেখাটা বা ফাইলটা পাঠান (WhatsApp, ইমেইল, পেনড্রাইভ — যেকোনোভাবে):')),
        h('textarea', { class: 'mono', readonly: 'readonly', rows: 3, style: 'width:100%' }, r.text),
        h('div', { class: 'row wrap' },
          h('button', { type: 'button', onclick: () => { navigator.clipboard.writeText(r.text); toast(t('কপি হয়েছে')); } }, icon('copy'), t('লেখাটা কপি')),
          h('button', { type: 'button', onclick: () => ctx.downloadJson({ format: 'securevault-share', text: r.text }, name) }, icon('download'), t('ফাইল ডাউনলোড'))),
        h('p', {}, t('২. এই ৬টা শব্দ অন্য পথে জানান (ফোন করে বা আলাদা অ্যাপে) — লেখার সাথে একই জায়গায় নয়:')),
        h('p', { class: 'mono share-pass' }, r.passphrase.split('-').join(' ')),
        h('p', { class: 'small muted' }, r.expiresAt
          ? t('{d} পর্যন্ত খোলা যাবে। মনে রাখবেন: যিনি পেলেন তাঁর কাছে একটা কপি থেকে যাবে।', { d: formatDate(r.expiresAt) })
          : t('মেয়াদ নেই। মনে রাখবেন: যিনি পেলেন তাঁর কাছে একটা কপি থেকে যাবে।')));
    } catch (e) {
      $('#shareMake').disabled = false;
      ctx.handleError(e);
    }
  };
}

let pendingShare = null;
async function openSharedItem(ev) {
  ev.preventDefault();
  const out = $('#shareOpenResult');
  try {
    const text = $('#shareText').value;
    const passphrase = $('#sharePass').value;
    const r = await send('share:open', { text, passphrase });
    pendingShare = { text, passphrase };
    const p = r.preview;
    out.hidden = false;
    out.className = 'card stack';
    out.replaceChildren(
      h('p', {}, h('b', {}, displayTitle(p)), p.site ? ` · ${p.site}` : '', p.username ? ` · ${p.username}` : ''),
      h('p', { class: 'small muted' }, [
        r.from ? t('পাঠিয়েছেন: {name}', { name: r.from }) : '',
        r.sharedAt ? `${t('তারিখ')}: ${formatDate(r.sharedAt)}` : '',
      ].filter(Boolean).join(' · ')),
      r.duplicate ? h('p', { class: 'flash warn' }, t('এই আইটেম আগে থেকেই আপনার ভল্টে আছে।')) : '',
      h('div', { class: 'row wrap' },
        h('button', { type: 'button', class: 'primary', onclick: importShared }, icon('plus'), t('ভল্টে যোগ করুন')),
        h('button', { type: 'button', onclick: () => { out.hidden = true; pendingShare = null; } }, t('বাতিল'))));
  } catch (e) {
    out.hidden = false;
    out.className = 'flash err';
    out.textContent = errorText(e);
  }
}

async function importShared() {
  if (!pendingShare) return;
  try {
    const r = await send('share:import', pendingShare);
    pendingShare = null;
    $('#shareText').value = '';
    $('#sharePass').value = '';
    $('#shareFile').value = '';
    $('#shareOpenResult').hidden = true;
    toast(t('“{name}” যোগ হয়েছে', { name: displayTitle(r.entry) }));
    await ctx.loadEntries();
  } catch (e) { ctx.handleError(e); }
}
