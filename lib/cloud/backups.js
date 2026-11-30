// Dated cloud backups: one file per day, the newest KEEP_DAILY days kept, plus the newest
// backup of each of the last KEEP_MONTHLY months. Pure logic, unit-testable.

export const BACKUP_PREFIX = 'backup-';
export const BACKUP_EXT = '.khvault';
export const KEEP_DAILY = 30;
export const KEEP_MONTHLY = 12;

const DAY_RE = /^backup-(\d{4}-\d{2}-\d{2})\.khvault$/;

/** File name of the backup for `date` (UTC day). */
export function backupName(date = new Date()) {
  return `${BACKUP_PREFIX}${new Date(date).toISOString().slice(0, 10)}${BACKUP_EXT}`;
}

/** The day ("YYYY-MM-DD") a backup file is for, or null when the name is not a backup. */
export function backupDay(name) {
  return DAY_RE.exec(String(name))?.[1] || null;
}

/** Was a backup made less than a day ago? */
export function backupDue(lastAt, now = Date.now()) {
  return !lastAt || now - lastAt >= 24 * 60 * 60 * 1000;
}

/**
 * Which backup files to delete. `files` = [{ id, name }]; anything not named like a backup
 * is never touched.
 */
export function backupsToDelete(files, { daily = KEEP_DAILY, monthly = KEEP_MONTHLY } = {}) {
  const dated = files
    .map((f) => ({ ...f, day: backupDay(f.name) }))
    .filter((f) => f.day)
    .sort((a, b) => b.day.localeCompare(a.day));
  // One file per day (a duplicate for the same day is always deleted).
  const perDay = [];
  const seen = new Set();
  const out = [];
  for (const f of dated) {
    if (seen.has(f.day)) out.push(f); else { seen.add(f.day); perDay.push(f); }
  }
  const keep = new Set(perDay.slice(0, daily));
  // Plus the newest backup of each of the newest `monthly` months.
  const months = new Set();
  for (const f of perDay) {
    const m = f.day.slice(0, 7);
    if (months.has(m) || months.size >= monthly) continue;
    months.add(m);
    keep.add(f);
  }
  for (const f of perDay) if (!keep.has(f)) out.push(f);
  return out.map((f) => ({ id: f.id, name: f.name }));
}
