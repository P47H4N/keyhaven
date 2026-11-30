// Trash (recycle bin): deleted items are kept for TRASH_DAYS so they can be restored.
// Pure logic, no chrome.* calls. The service worker stores the list encrypted with the
// vault's data key under its own storage key, so the vault, sync and backup formats do
// not change. The trash stays on this computer: a deletion still syncs as a tombstone.

export const TRASH_DAYS = 30;
export const TRASH_MAX = 500;
const DAY = 24 * 60 * 60 * 1000;

/** Drop items older than TRASH_DAYS, and the oldest beyond TRASH_MAX. Newest first. */
export function purgeTrash(trash, now = Date.now()) {
  const cutoff = now - TRASH_DAYS * DAY;
  return (Array.isArray(trash) ? trash : [])
    .filter((t) => t?.entry?.id && Number(t.deletedAt) > cutoff)
    .sort((a, b) => b.deletedAt - a.deletedAt)
    .slice(0, TRASH_MAX);
}

/** Put an entry in the trash (replacing an older copy with the same id). */
export function addToTrash(trash, entry, now = Date.now()) {
  if (!entry?.id) return purgeTrash(trash, now);
  return purgeTrash([{ entry, deletedAt: now }, ...(trash || []).filter((t) => t?.entry?.id !== entry.id)], now);
}

/**
 * Take an entry back out of the trash. Its updatedAt becomes `now`, newer than its
 * tombstone, so a sync keeps it on every computer instead of deleting it again.
 * @returns {{ trash, entry }} entry is null when the id is not in the trash.
 */
export function restoreFromTrash(trash, id, now = Date.now()) {
  const item = (trash || []).find((t) => t?.entry?.id === id);
  if (!item) return { trash: purgeTrash(trash, now), entry: null };
  return { trash: purgeTrash(trash.filter((t) => t !== item), now), entry: { ...item.entry, updatedAt: now } };
}

/** Days left before an item is removed for good (at least 0). */
export function daysLeft(deletedAt, now = Date.now()) {
  return Math.max(0, Math.ceil((Number(deletedAt) + TRASH_DAYS * DAY - now) / DAY));
}
