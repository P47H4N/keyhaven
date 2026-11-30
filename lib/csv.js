// CSV parsing (RFC 4180: quoted fields, "" escapes, commas and newlines inside quotes)
// and conversion of Chrome's password export (name,url,username,password,note).

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const s = String(text).replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((f) => f !== ''));
}

// Column names used by Chrome/Edge, Firefox, Bitwarden, LastPass, 1Password and others.
const ALIASES = {
  url: ['url', 'login_uri', 'website', 'web site', 'uri', 'login url', 'urls', 'address'],
  username: ['username', 'login_username', 'user name', 'login', 'email', 'user', 'login name'],
  password: ['password', 'login_password', 'pass'],
  title: ['name', 'title', 'item name', 'account'],
  note: ['note', 'notes', 'extra', 'comments', 'comment'],
  totp: ['totp', 'login_totp', 'otpauth', 'one-time password', 'otp', 'one time password', '2fa'],
  tags: ['tags', 'grouping', 'folder', 'group', 'category'],
  type: ['type'],
  fields: ['fields'],
  favorite: ['favorite', 'fav', 'favorite status'],
};

function detectSource(header) {
  const has = (...names) => names.every((n) => header.includes(n));
  if (has('login_uri', 'login_password')) return 'bitwarden';
  if (has('grouping', 'extra')) return 'lastpass';
  if (has('httprealm', 'formactionorigin')) return 'firefox';
  if (has('otpauth') || (has('title') && has('url') && !has('name'))) return '1password';
  if (has('name', 'url', 'username', 'password')) return 'chrome';
  return 'csv';
}

const truthy = (v) => /^(1|true|yes|favorite|favourite)$/i.test(String(v || '').trim());

/** Bitwarden "fields" column: one "name: value" per line. */
function parseFieldList(text) {
  return String(text || '').split(/\r?\n/).map((line) => {
    const i = line.indexOf(': ');
    return i > 0 ? { name: line.slice(0, i), value: line.slice(i + 2) } : null;
  }).filter(Boolean);
}

/**
 * Password exports from other managers and browsers.
 * Returns { entries, skipped, source } or throws Error('CSV_FORMAT').
 */
export function parsePasswordCsv(text) {
  const rows = parseCsv(text);
  if (!rows.length) throw new Error('CSV_FORMAT');
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const col = (key) => {
    for (const name of ALIASES[key]) { const i = header.indexOf(name); if (i >= 0) return i; }
    return -1;
  };
  const idx = Object.fromEntries(Object.keys(ALIASES).map((k) => [k, col(k)]));
  if (idx.password < 0 || (idx.url < 0 && idx.title < 0)) throw new Error('CSV_FORMAT');
  const source = detectSource(header);
  const get = (r, k) => (idx[k] >= 0 ? r[idx[k]] ?? '' : '');

  const entries = [];
  let skipped = 0;
  for (const r of rows.slice(1)) {
    const rawUrl = get(r, 'url').trim();
    const password = get(r, 'password');
    const title = get(r, 'title').trim();
    const note = get(r, 'note');
    const tags = get(r, 'tags').split(/[,/\\]/).map((t) => t.trim()).filter(Boolean);
    const favorite = truthy(get(r, 'favorite'));
    const fields = idx.fields >= 0 ? parseFieldList(get(r, 'fields')) : [];
    const isNote = get(r, 'type').toLowerCase() === 'note' || rawUrl === 'http://sn';
    if (isNote) {
      if (!title && !note) { skipped++; continue; }
      entries.push({ type: 'note', title: title || 'Note', note, tags, fields, favorite });
      continue;
    }
    // Bitwarden puts several addresses in one cell separated by commas.
    const urls = rawUrl.split(/,(?=\s*[a-z][a-z0-9+.-]*:\/\/)/i).map((u) => u.trim()).filter(Boolean);
    if (!password || (!urls.length && !title)) { skipped++; continue; }
    entries.push({
      type: 'login',
      title,
      url: urls[0] || '',
      urls: urls.slice(1),
      username: get(r, 'username'),
      password,
      totp: get(r, 'totp'),
      note,
      tags,
      fields,
      favorite,
    });
  }
  return { entries, skipped, source };
}

/** Kept for older callers: Chrome's export is one of the formats parsePasswordCsv reads. */
export const parseChromeExport = parsePasswordCsv;
