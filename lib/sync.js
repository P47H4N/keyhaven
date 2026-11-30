// Folder sync: two copies of the same vault (same data key) are merged entry by entry.
// The newest edit of each entry wins; a deletion wins over any edit made before it.
// Pure logic, no chrome.* or file access, so it is unit-testable.

export const SYNC_FORMAT = 'securevault-sync';
const TOMBSTONE_DAYS = 365;

export function mergeData(a, b, now = Date.now()) {
  const deleted = new Map();
  for (const t of [...(a.deleted || []), ...(b.deleted || [])]) {
    if (!t?.id) continue;
    deleted.set(t.id, Math.max(deleted.get(t.id) || 0, Number(t.deletedAt) || 0));
  }
  const byId = new Map();
  for (const e of [...(a.entries || []), ...(b.entries || [])]) {
    if (!e?.id) continue;
    const prev = byId.get(e.id);
    if (!prev || (Number(e.updatedAt) || 0) > (Number(prev.updatedAt) || 0)) byId.set(e.id, e);
  }
  const entries = [...byId.values()].filter((e) => !(deleted.get(e.id) >= (Number(e.updatedAt) || 0)));
  const cutoff = now - TOMBSTONE_DAYS * 24 * 60 * 60 * 1000;
  const tombs = [...deleted].filter(([, at]) => at > cutoff).map(([id, deletedAt]) => ({ id, deletedAt }));
  return { entries, deleted: tombs };
}

/** Did the merge change anything compared with `side`? */
export function differs(side, merged) {
  const key = (d) => JSON.stringify([
    (d.entries || []).map((e) => `${e.id}:${e.updatedAt}`).sort(),
    (d.deleted || []).map((t) => `${t.id}:${t.deletedAt}`).sort(),
  ]);
  return key(side) !== key(merged);
}

/** Of two records holding the same data key, which password/recovery wrapping is newer? */
export function newerKeys(local, remote) {
  return (Number(remote.keysUpdatedAt) || 0) > (Number(local.keysUpdatedAt) || 0) ? remote : local;
}
