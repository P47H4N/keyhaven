// Encrypted attachments: small files (an ID scan, a recovery-codes PDF) kept inside an item.
// They live in the vault data itself, so they are encrypted with it and go wherever the vault
// goes (sync, backups, trash, sharing) with no extra code. That is why files are kept small.
// Pure logic: no DOM, no chrome.*.

export const ATTACH_MAX_BYTES = 2 * 1024 * 1024; // one file
export const ATTACH_MAX_PER_ITEM = 10;
export const ATTACH_MAX_TOTAL = 25 * 1024 * 1024; // the whole vault (needs "unlimitedStorage")

const B64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

/** Bytes in a base64 string (without decoding it). */
export function b64Size(b64) {
  const s = String(b64 || '');
  return Math.floor((s.length * 3) / 4) - (s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0);
}

// Characters no file system takes, and control characters (code < 32), become "_".
const BAD_NAME_CHARS = '\\/:*?"<>|';
const cleanName = (n) => [...String(n ?? '')].map((c) => (c.charCodeAt(0) < 32 || BAD_NAME_CHARS.includes(c) ? '_' : c)).join('').trim().slice(0, 200) || 'file';
const cleanMime = (m) => (/^[\w.+-]+\/[\w.+-]+$/.test(String(m || '')) ? String(m).slice(0, 100).toLowerCase() : 'application/octet-stream');
const cleanId = (id) => (typeof id === 'string' && /^[A-Za-z0-9_-]{6,40}$/.test(id) ? id : null);

function newAttId() {
  const b = crypto.getRandomValues(new Uint8Array(12));
  return btoa(String.fromCharCode(...b)).replace(/[+/=]/g, (c) => ({ '+': '-', '/': '_', '=': '' }[c]));
}

/** A complete new attachment from the UI or a file; throws ATTACH_TOO_BIG / ATTACH_FORMAT. */
export function cleanAttachment(a, { keepTimes = false } = {}) {
  const data = String(a?.data ?? '');
  if (!data || !B64_RE.test(data)) throw new Error('ATTACH_FORMAT');
  const size = b64Size(data);
  if (size > ATTACH_MAX_BYTES) throw new Error('ATTACH_TOO_BIG');
  return {
    id: (keepTimes && cleanId(a.id)) || newAttId(),
    name: cleanName(a.name),
    mime: cleanMime(a.mime),
    size,
    addedAt: (keepTimes && Number(a.addedAt)) || Date.now(),
    data,
  };
}

/**
 * The attachments an item keeps after a save.
 * `input` undefined → the stored ones. Otherwise each element is either { id } of a stored
 * one (kept as stored; the UI never holds the file data), or a new file with `data`.
 */
export function mergeAttachments(input, stored = [], { keepTimes = false } = {}) {
  if (!Array.isArray(input)) return stored;
  const out = [];
  const seen = new Set();
  for (const a of input) {
    const old = stored.find((x) => x.id === a?.id);
    let v = null;
    if (old) v = old; // a stored file never changes; the UI sends only its id
    else if (a?.data) v = cleanAttachment(a, { keepTimes });
    if (!v || seen.has(v.id)) continue;
    seen.add(v.id);
    out.push(v);
  }
  if (out.length > ATTACH_MAX_PER_ITEM) throw new Error('ATTACH_TOO_MANY');
  return out;
}

/** What lists and the editor may see: everything but the file data. */
export function attachmentView({ data: _data, ...rest }) {
  return rest;
}

/** Bytes used by every attachment in these entries. */
export const attachmentsSize = (entries) => entries.reduce((n, e) => n + (e.attachments || []).reduce((m, a) => m + (a.size || 0), 0), 0);

/** "1.2 MB" */
export function sizeLabel(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
