// The add/edit form for every item type, shared by the popup and the vault page.
// Built with createElement only; values never go through innerHTML.
import { h, icon, iconButton, t, num, bindReveal, totpView, formatDate, send, toast, errorText, TYPE_ICON, TYPE_LABEL } from './ui.js';
import { generatePassword, passwordStrength, STRENGTH_LABELS } from './generator.js';
import { isValidTotp } from './totp.js';
import { FIELD_TYPES, wifiQrText } from './itemtypes.js';
import { ATTACH_MAX_BYTES, ATTACH_MAX_PER_ITEM, sizeLabel } from './attachments.js';
import { qrSvg } from './qr.js';

const MAIN_TYPES = ['login', 'card', 'note', 'identity'];

/** Read a picked file as base64 (no data: prefix). */
export function fileToB64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
    r.onerror = () => reject(Object.assign(new Error('ATTACH_FORMAT'), { code: 'ATTACH_FORMAT' }));
    r.readAsDataURL(file);
  });
}

/** Ask the service worker for an attachment and hand it to the browser as a download. */
export async function saveAttachment(entryId, att) {
  const { attachment } = await send('attachment:get', { id: entryId, attId: att.id });
  const bin = atob(attachment.data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([bytes], { type: attachment.mime }));
  const a = h('a', { href: url, download: attachment.name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** An inline "join Wi-Fi" QR code (SVG from our own encoder, no remote image). */
export function wifiQr(e) {
  const box = h('div', { class: 'qr-box', role: 'img', 'aria-label': t('Wi-Fi-এ যোগ দেওয়ার QR কোড') });
  const svg = new DOMParser().parseFromString(qrSvg(wifiQrText(e), { scale: 5 }), 'image/svg+xml').documentElement;
  box.append(document.importNode(svg, true), h('p', { class: 'small muted' }, t('ফোনের ক্যামেরা দিয়ে স্ক্যান করলে এই Wi-Fi-এ যুক্ত হবে।')));
  return box;
}

let uid = 0;

/**
 * @param {Record<string, any>|null} existing  full entry (with secrets) or null for a new one
 * @param {{ defaults?: Record<string, any>, gen?: Record<string, any>, onCopy?: (value: string, kind?: string) => void, compact?: boolean }} [opts]
 *   defaults for a new item, generator options, copy callback, compact layout
 * @returns {{ node: HTMLElement, read: () => object, focus: () => void, type: () => string }}
 */
export function buildEditor(existing, { defaults = {}, gen = { length: 20 }, onCopy, compact = false } = {}) {
  const id = `ed${++uid}`;
  const state = {
    type: existing?.type || defaults.type || 'login',
    title: existing?.title ?? defaults.title ?? '',
    note: existing?.note ?? '',
    tags: (existing?.tags || []).join(', '),
    favorite: !!existing?.favorite,
    fields: (existing?.fields || []).map((f) => ({ ...f })),
    // Passkeys arrive without their private keys; saving sends back only the ids to keep.
    passkeys: (existing?.passkeys || []).map((p) => ({ ...p })),
    // Attachments arrive without their data; saving sends back the ids to keep plus new files.
    attachments: (existing?.attachments || []).map((a) => ({ ...a })),
  };
  const values = { ...defaults, ...(existing || {}) };
  const inputs = {};
  const root = h('div', { class: 'editor' });
  const body = h('div', { class: 'editor-body' });

  const label = (key, text) => h('label', { for: `${id}-${key}` }, t(text));
  const text = (key, opts = {}) => {
    const el = h('input', { type: 'text', id: `${id}-${key}`, value: values[key] ?? '', spellcheck: 'false', autocomplete: 'off', ...opts });
    inputs[key] = el;
    return el;
  };
  const secret = (key, extra = []) => {
    const el = h('input', { type: 'password', id: `${id}-${key}`, value: values[key] ?? '', spellcheck: 'false', autocomplete: 'off' });
    inputs[key] = el;
    const reveal = h('button', { type: 'button', class: 'icon-btn reveal', title: t('দেখুন'), 'aria-label': t('দেখুন') });
    bindReveal(reveal, el);
    return { el, reveal, row: h('div', { class: 'input-row' }, h('div', { class: 'pw-wrap grow' }, el, reveal), ...extra) };
  };
  const copyBtn = (key, kind) => onCopy && iconButton('copy', t('কপি'), () => inputs[key].value && onCopy(inputs[key].value, kind));

  // ----- type switcher (new items only) -----
  // The four common types as buttons; the rest (SSH key, Wi-Fi, bank …) in a "more" list.
  const switchTo = (type) => { saveCommon(); state.type = type; paintTypeBar(); paint(); focus(); };
  const moreTypes = !existing && h('select', {
    class: 'type-more', 'aria-label': t('আরও ধরন'), onchange: (ev) => ev.target.value && switchTo(ev.target.value),
  }, h('option', { value: '' }, t('আরও ধরন…')), ...Object.keys(FIELD_TYPES).map((type) => h('option', { value: type }, t(TYPE_LABEL[type]))));
  const typeBar = !existing && h('div', { class: 'type-bar-wrap' },
    h('div', { class: 'type-bar', role: 'group', 'aria-label': t('আইটেমের ধরন') },
      ...MAIN_TYPES.map((type) => h('button', {
        type: 'button', 'data-type': type, 'aria-pressed': String(type === state.type), onclick: () => switchTo(type),
      }, icon(TYPE_ICON[type], 16), t(TYPE_LABEL[type])))),
    moreTypes);
  function paintTypeBar() {
    typeBar?.querySelectorAll('[data-type]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.type === state.type)));
    if (moreTypes) {
      moreTypes.value = FIELD_TYPES[state.type] ? state.type : '';
      moreTypes.classList.toggle('on', !!FIELD_TYPES[state.type]);
    }
  }

  // ----- pieces -----
  function loginFields() {
    const meter = h('div', { class: 'meter' }, h('span'));
    const meterLabel = h('p', { class: 'small muted meter-label' });
    const pw = secret('password', [
      copyBtn('password', 'password'),
      iconButton('refresh', t('শক্ত পাসওয়ার্ড বানান'), () => {
        pw.el.value = generatePassword(gen);
        pw.el.type = 'text';
        pw.reveal.replaceChildren(icon('eyeOff'));
        paintMeter();
      }),
    ]);
    const paintMeter = () => {
      const v = pw.el.value;
      const { score } = passwordStrength(v);
      meter.dataset.score = v ? score : '';
      meterLabel.textContent = v ? `${t('শক্তি')}: ${t(STRENGTH_LABELS[score])}` : '';
    };
    pw.el.addEventListener('input', paintMeter);
    paintMeter();

    const urls = h('textarea', { id: `${id}-urls`, rows: 2, spellcheck: 'false', placeholder: 'https://login.example.com' }, (values.urls || []).join('\n'));
    inputs.urls = urls;
    const sub = h('input', { type: 'checkbox', id: `${id}-sub`, checked: !!values.matchSubdomains });
    inputs.matchSubdomains = sub;

    const totp = text('totp', { placeholder: t('Base32 কোড বা otpauth:// লিংক') });
    const totpOut = h('div', { class: 'totp-preview' });
    const paintTotp = () => {
      const v = totp.value.trim();
      if (!v) totpOut.replaceChildren();
      else if (!isValidTotp(v)) totpOut.replaceChildren(h('span', { class: 'small err-text' }, t('সঠিক 2FA secret মনে হচ্ছে না।')));
      else totpOut.replaceChildren(totpView(v, (c) => onCopy?.(c, 'totp')));
    };
    totp.addEventListener('change', paintTotp);
    totp.addEventListener('paste', () => setTimeout(paintTotp));
    paintTotp();

    const more = h('details', { class: 'more', open: (values.urls || []).length || values.matchSubdomains ? true : null },
      h('summary', {}, t('আরও ঠিকানা ও মেলানোর নিয়ম')),
      label('urls', 'আরও ঠিকানা (এক লাইনে একটা)'), urls,
      h('label', { class: 'check', for: `${id}-sub` }, sub,
        h('span', {}, t('এই সাইটের সব subdomain-এও বসান'), h('small', { class: 'muted block' }, t('যেমন google.com সেভ করলে mail.google.com-এও চলবে। বন্ধ থাকলে শুধু হুবহু একই ঠিকানায়।')))));

    return [
      label('url', 'ওয়েবসাইট'), text('url', { placeholder: 'https://example.com' }),
      more,
      label('username', 'ইউজারনেম / ইমেইল'),
      h('div', { class: 'input-row' }, text('username', { class: 'grow' }), copyBtn('username', 'username')),
      label('password', state.passkeys.length ? 'পাসওয়ার্ড (ঐচ্ছিক, passkey আছে)' : 'পাসওয়ার্ড'), pw.row, meter, meterLabel,
      ...(passkeysBlock() || []),
      label('totp', '2FA (TOTP) secret — ঐচ্ছিক'), totp,
      h('p', { class: 'small muted' }, t('সাইটে 2FA চালু করার সময় QR কোডের নিচে "Can’t scan? / কোডটা দেখান" চাপলে যে লেখা আসে, সেটা এখানে দিন।')),
      totpOut,
    ];
  }

  function passkeysBlock() {
    if (!state.passkeys.length) return null;
    const list = h('div', { class: 'history' });
    const paintKeys = () => {
      list.replaceChildren(...state.passkeys.map((p, i) => h('div', { class: 'history-row' },
        icon('passkey', 16),
        h('span', { class: 'grow' }, h('span', { class: 'block' }, p.userName || p.userDisplayName || p.rpId),
          h('span', { class: 'muted small' }, `${p.rpId} · ${t('তৈরি')} ${formatDate(p.createdAt)}`)),
        iconButton('trash', t('Passkey মুছুন'), () => { state.passkeys.splice(i, 1); paintKeys(); }))));
      if (!state.passkeys.length) list.replaceChildren(h('p', { class: 'small muted' }, t('সেভ করলে passkey মুছে যাবে। সাইটের অ্যাকাউন্ট সেটিংস থেকেও সেটা সরিয়ে দিন।')));
    };
    paintKeys();
    return [h('span', { class: 'label-like block', style: 'margin:14px 0 4px' }, t('Passkey')), list];
  }

  function cardFields() {
    const month = h('select', { id: `${id}-expMonth` }, h('option', { value: '' }, t('মাস')),
      ...Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0')).map((m) => h('option', { value: m }, m)));
    month.value = values.expMonth || '';
    inputs.expMonth = month;
    const cvv = secret('cvv', [copyBtn('cvv', 'secret')]);
    cvv.el.inputMode = 'numeric';
    return [
      label('cardholder', 'কার্ডে লেখা নাম'), text('cardholder'),
      label('number', 'কার্ড নম্বর'),
      h('div', { class: 'input-row' }, text('number', { inputmode: 'numeric', class: 'grow mono' }), copyBtn('number', 'secret')),
      h('div', { class: 'grid3' },
        h('div', {}, label('expMonth', 'মেয়াদ: মাস'), month),
        h('div', {}, label('expYear', 'মেয়াদ: বছর'), text('expYear', { inputmode: 'numeric', placeholder: '2029', maxlength: 4 })),
        h('div', {}, label('cvv', 'CVV'), cvv.row)),
    ];
  }

  function identityFields() {
    const f = (key, txt, opts) => [label(key, txt), text(key, opts)];
    return [
      ...f('fullName', 'পুরো নাম'),
      h('div', { class: 'grid2' }, h('div', {}, ...f('email', 'ইমেইল')), h('div', {}, ...f('phone', 'ফোন'))),
      ...f('company', 'প্রতিষ্ঠান'),
      ...f('address1', 'ঠিকানা (লাইন ১)'),
      ...f('address2', 'ঠিকানা (লাইন ২)'),
      h('div', { class: 'grid2' }, h('div', {}, ...f('city', 'শহর')), h('div', {}, ...f('state', 'বিভাগ / রাজ্য'))),
      h('div', { class: 'grid2' }, h('div', {}, ...f('postcode', 'পোস্ট কোড')), h('div', {}, ...f('country', 'দেশ'))),
      h('details', { class: 'more', open: values.nid || values.passport || values.birthDate ? true : null },
        h('summary', {}, t('জাতীয় পরিচয়পত্র ও পাসপোর্ট')),
        h('div', { class: 'grid2' }, h('div', {}, ...f('nid', 'NID নম্বর', { inputmode: 'numeric', class: 'mono' })), h('div', {}, ...f('birthDate', 'জন্ম তারিখ', { placeholder: 'YYYY-MM-DD' }))),
        h('div', { class: 'grid2' }, h('div', {}, ...f('passport', 'পাসপোর্ট নম্বর', { class: 'mono' })), h('div', {}, ...f('passportExpiry', 'পাসপোর্টের মেয়াদ', { placeholder: 'YYYY-MM-DD' })))),
    ];
  }

  /** SSH key, API key, Wi-Fi, licence, wallet, bank: built from lib/itemtypes.js. */
  function schemaFields() {
    const spec = FIELD_TYPES[state.type];
    const out = [];
    for (const f of spec.fields) {
      if (f.check) {
        const box = h('input', { type: 'checkbox', id: `${id}-${f.key}`, checked: !!values[f.key] });
        inputs[f.key] = box;
        out.push(h('label', { class: 'check', for: `${id}-${f.key}` }, box, h('span', {}, t(f.label))));
        continue;
      }
      out.push(label(f.key, f.label));
      if (f.options) {
        const sel = h('select', { id: `${id}-${f.key}` }, ...f.options.map(([k, l]) => h('option', { value: k }, t(l))));
        sel.value = values[f.key] || f.options[0][0];
        inputs[f.key] = sel;
        out.push(sel);
        continue;
      }
      const isSet = f.protect && existing?.protectedSet?.[f.key];
      const placeholder = isSet ? t('সেভ করা আছে — বদলাতে চাইলে নতুনটা লিখুন') : f.placeholder ? t(f.placeholder) : '';
      const cls = [f.mono && 'mono', 'grow'].filter(Boolean).join(' ');
      let el;
      if (f.multiline) {
        el = h('textarea', { id: `${id}-${f.key}`, rows: f.secret ? 4 : 3, spellcheck: 'false', class: cls, placeholder }, f.protect ? '' : values[f.key] ?? '');
        if (f.secret && !f.protect) el.classList.add('masked');
      } else {
        el = h('input', { type: f.secret ? 'password' : 'text', id: `${id}-${f.key}`, value: f.protect ? '' : values[f.key] ?? '', spellcheck: 'false', autocomplete: 'off', class: cls, placeholder });
      }
      inputs[f.key] = el;
      const extra = [];
      if (f.secret) {
        const reveal = h('button', { type: 'button', class: 'icon-btn reveal', title: t('দেখুন'), 'aria-label': t('দেখুন') });
        if (f.multiline) {
          reveal.append(icon(el.classList.contains('masked') ? 'eye' : 'eyeOff'));
          reveal.addEventListener('click', () => { const on = el.classList.toggle('masked'); reveal.replaceChildren(icon(on ? 'eye' : 'eyeOff')); });
        } else bindReveal(reveal, el);
        extra.push(reveal);
      }
      if (onCopy && !f.protect) extra.push(iconButton('copy', t('কপি'), () => el.value && onCopy(el.value, f.secret ? 'secret' : 'text')));
      if (state.type === 'wifi' && f.key === 'password') {
        extra.push(iconButton('refresh', t('শক্ত পাসওয়ার্ড বানান'), () => { el.value = generatePassword({ length: 20, symbols: false }); el.type = 'text'; }));
      }
      out.push(extra.length ? h('div', { class: 'input-row' }, h('div', { class: f.secret && !f.multiline ? 'pw-wrap grow' : 'grow' }, el), ...extra) : el);
      if (f.protect) out.push(h('p', { class: 'small muted' }, t('খুব গোপন: সেভ করার পর দেখতে বা কপি করতে আবার master password লাগবে।')));
    }
    if (state.type === 'wifi') {
      const qrOut = h('div');
      out.push(h('button', { type: 'button', class: 'ghost small-btn', onclick: () => {
        saveCommon();
        if (!values.ssid) { inputs.ssid?.focus(); return; }
        qrOut.replaceChildren(wifiQr({ ...values }));
      } }, icon('qr', 16), t('যোগ দেওয়ার QR দেখান')), qrOut);
    }
    return out;
  }

  function attachmentsBlock() {
    const list = h('div', { class: 'history' });
    const picker = h('input', { type: 'file', multiple: true, hidden: true, onchange: async (ev) => {
      for (const file of [...ev.target.files]) {
        if (state.attachments.length >= ATTACH_MAX_PER_ITEM) { toast(errorText({ code: 'ATTACH_TOO_MANY' }), 'err', 4000); break; }
        if (file.size > ATTACH_MAX_BYTES) { toast(`${file.name}: ${errorText({ code: 'ATTACH_TOO_BIG' })}`, 'err', 4500); continue; }
        try {
          state.attachments.push({ name: file.name, mime: file.type, size: file.size, data: await fileToB64(file), fresh: true });
        } catch (err) { toast(errorText(err), 'err'); }
      }
      ev.target.value = '';
      paintList();
      summaryCount.textContent = state.attachments.length ? ` (${num(state.attachments.length)})` : '';
    } });
    const summaryCount = h('span', {}, state.attachments.length ? ` (${num(state.attachments.length)})` : '');
    const paintList = () => {
      list.replaceChildren(...state.attachments.map((a, i) => h('div', { class: 'history-row' },
        icon('paperclip', 16),
        h('span', { class: 'grow', style: 'min-width:0' }, h('span', { class: 'block ellipsis' }, a.name),
          h('span', { class: 'muted small' }, a.fresh ? `${sizeLabel(a.size)} · ${t('সেভ করলে যোগ হবে')}` : `${sizeLabel(a.size)} · ${formatDate(a.addedAt)}`)),
        !a.fresh && existing?.id && iconButton('download', t('ফাইলটা সেভ করুন'), async () => {
          try { await saveAttachment(existing.id, a); } catch (err) { toast(errorText(err), 'err'); }
        }),
        iconButton('trash', t('ফাইল সরান'), () => { state.attachments.splice(i, 1); paintList(); }))));
    };
    paintList();
    return h('details', { class: 'more', open: state.attachments.length ? true : null },
      h('summary', {}, t('ফাইল সংযুক্তি'), summaryCount),
      h('p', { class: 'small muted' }, t('ছোট ফাইল (ID-র ছবি, recovery কোডের PDF) ভল্টের ভেতরে encrypted থাকে, sync ও ব্যাকআপেও যায়। প্রতি ফাইল সর্বোচ্চ ২ MB।')),
      list,
      h('button', { type: 'button', class: 'ghost small-btn', onclick: () => picker.click() }, icon('plus', 16), t('ফাইল যোগ করুন')),
      picker);
  }

  function customFields() {
    const list = h('div', { class: 'custom-fields' });
    const paintList = () => {
      list.replaceChildren(...state.fields.map((f, i) => {
        const name = h('input', { type: 'text', value: f.name, placeholder: t('নাম'), 'aria-label': t('ফিল্ডের নাম'), oninput: (ev) => { f.name = ev.target.value; } });
        const val = h('input', { type: f.hidden ? 'password' : 'text', value: f.value, placeholder: t('মান'), 'aria-label': t('ফিল্ডের মান'), spellcheck: 'false', oninput: (ev) => { f.value = ev.target.value; } });
        const hide = iconButton(f.hidden ? 'eyeOff' : 'eye', t('গোপন রাখুন / দেখান'), () => { f.hidden = !f.hidden; paintList(); });
        hide.classList.toggle('on', f.hidden);
        return h('div', { class: 'cf-row' }, name, val, hide,
          onCopy && iconButton('copy', t('কপি'), () => f.value && onCopy(f.value, f.hidden ? 'secret' : 'text')),
          iconButton('minus', t('সরিয়ে দিন'), () => { state.fields.splice(i, 1); paintList(); }));
      }));
    };
    paintList();
    return [
      h('div', { class: 'cf-head' }, h('span', { class: 'label-like' }, t('নিজের ফিল্ড')),
        h('button', { type: 'button', class: 'ghost small-btn', onclick: () => { state.fields.push({ name: '', value: '', hidden: false }); paintList(); list.lastElementChild?.querySelector('input')?.focus(); } }, icon('plus', 16), t('যোগ করুন'))),
      list,
    ];
  }

  function historyBlock() {
    const hist = existing?.passwordHistory || [];
    if (state.type !== 'login' || !hist.length) return null;
    return h('details', { class: 'more' },
      h('summary', {}, t('আগের পাসওয়ার্ড ({n})', { n: hist.length })),
      h('div', { class: 'history' }, ...hist.map((p) => {
        const v = h('span', { class: 'mono' }, '••••••••');
        let shown = false;
        return h('div', { class: 'history-row' }, v, h('span', { class: 'muted small grow' }, formatDate(p.changedAt)),
          iconButton('eye', t('দেখুন'), () => { shown = !shown; v.textContent = shown ? p.password : '••••••••'; }),
          onCopy && iconButton('copy', t('কপি'), () => onCopy(p.password, 'password')));
      })));
  }

  function saveCommon() {
    if (inputs.title) state.title = inputs.title.value;
    if (inputs.note) state.note = inputs.note.value;
    if (inputs.tags) state.tags = inputs.tags.value;
    if (inputs.favorite) state.favorite = inputs.favorite.checked;
    for (const [k, el] of Object.entries(inputs)) {
      if (!['title', 'note', 'tags', 'favorite'].includes(k)) values[k] = el.type === 'checkbox' ? el.checked : el.value;
    }
    if (typeof values.urls === 'string') values.urls = values.urls.split(/\r?\n/);
  }

  function paint() {
    for (const k of Object.keys(inputs)) delete inputs[k];
    const title = h('input', { type: 'text', id: `${id}-title`, value: state.title, placeholder: state.type === 'login' ? t('যেমন: Gmail') : '' });
    inputs.title = title;
    const note = h('textarea', { id: `${id}-note`, rows: state.type === 'note' ? 8 : 3 }, state.note);
    inputs.note = note;
    const tags = h('input', { type: 'text', id: `${id}-tags`, value: state.tags, placeholder: t('যেমন: কাজ, ব্যাংক') });
    inputs.tags = tags;
    const fav = h('input', { type: 'checkbox', id: `${id}-fav`, checked: state.favorite });
    inputs.favorite = fav;
    const typeSpecific = FIELD_TYPES[state.type] ? schemaFields() : { login: loginFields, card: cardFields, identity: identityFields, note: () => [] }[state.type]();
    body.replaceChildren(...[
      label('title', state.type === 'note' ? 'শিরোনাম' : 'নাম'), title,
      ...typeSpecific,
      label('note', state.type === 'note' ? 'নোট (encrypted থাকবে)' : 'নোট'), note,
      label('tags', 'ট্যাগ (কমা দিয়ে আলাদা)'), tags,
      h('label', { class: 'check', for: `${id}-fav` }, fav, icon('star', 16), t('প্রিয় (তালিকার ওপরে থাকবে)')),
      ...(compact ? [h('details', { class: 'more' }, h('summary', {}, t('নিজের ফিল্ড')), ...customFields())] : customFields()),
      attachmentsBlock(),
      historyBlock(),
    ].filter(Boolean));
  }

  function read() {
    saveCommon();
    const out = {
      id: existing?.id, type: state.type, title: state.title, note: state.note, tags: state.tags,
      favorite: state.favorite, fields: state.fields,
    };
    const keys = {
      login: ['url', 'urls', 'matchSubdomains', 'username', 'password', 'totp'],
      card: ['cardholder', 'number', 'expMonth', 'expYear', 'cvv'],
      identity: ['fullName', 'email', 'phone', 'company', 'address1', 'address2', 'city', 'state', 'postcode', 'country', 'nid', 'passport', 'passportExpiry', 'birthDate'],
      note: [],
      ...Object.fromEntries(Object.entries(FIELD_TYPES).map(([k, v]) => [k, v.fields.map((f) => f.key)])),
    }[state.type];
    for (const k of keys) out[k] = values[k];
    if (state.type === 'login') out.passkeys = state.passkeys.map((p) => ({ credentialId: p.credentialId }));
    out.attachments = state.attachments.map((a) => (a.fresh ? { name: a.name, mime: a.mime, data: a.data } : { id: a.id }));
    return out;
  }

  function focus() {
    const first = existing
      ? inputs.password || inputs.number || inputs.fullName || inputs.key || inputs.ssid || inputs.note
      : state.type === 'login' && values.url ? inputs.username : inputs.title;
    first?.focus();
  }

  root.append(...[typeBar, body].filter(Boolean));
  paint();
  return { node: root, read, focus, type: () => state.type };
}

/** Fill-in values for a new login on the current site. */
export function loginDefaults(site, origin) {
  return { type: 'login', title: site || '', url: origin || '' };
}

export { num };
