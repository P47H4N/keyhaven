import { test } from 'node:test';
import assert from 'node:assert/strict';
import { purgeTrash, addToTrash, restoreFromTrash, daysLeft, TRASH_DAYS, TRASH_MAX } from '../lib/trash.js';
import { mergeData } from '../lib/sync.js';
import { tombstone } from '../lib/vault.js';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 10, 29);
const e = (id, updatedAt = NOW - 10 * DAY) => ({ id, title: id, updatedAt });

test('deleted items go to the trash, newest first, one copy per id', () => {
  let trash = addToTrash([], e('a'), NOW - 2 * DAY);
  trash = addToTrash(trash, e('b'), NOW - DAY);
  trash = addToTrash(trash, e('a'), NOW);
  assert.deepEqual(trash.map((t) => t.entry.id), ['a', 'b']);
  assert.equal(trash[0].deletedAt, NOW);
});

test('items older than the trash period are removed for good', () => {
  const trash = [
    { entry: e('old'), deletedAt: NOW - (TRASH_DAYS + 1) * DAY },
    { entry: e('new'), deletedAt: NOW - DAY },
    { entry: null, deletedAt: NOW },
  ];
  assert.deepEqual(purgeTrash(trash, NOW).map((t) => t.entry.id), ['new']);
});

test('the trash never grows past TRASH_MAX', () => {
  let trash = [];
  for (let i = 0; i < TRASH_MAX + 20; i++) trash = addToTrash(trash, e(`x${i}`), NOW + i);
  assert.equal(trash.length, TRASH_MAX);
  assert.equal(trash[0].entry.id, `x${TRASH_MAX + 19}`);
});

test('restoring takes the item out and makes it newer than its tombstone', () => {
  const deletedAt = NOW - DAY;
  const trash = addToTrash([], e('a'), deletedAt);
  const r = restoreFromTrash(trash, 'a', NOW);
  assert.equal(r.trash.length, 0);
  assert.equal(r.entry.updatedAt, NOW);

  // A sync with another computer that still holds the tombstone keeps the restored item.
  const merged = mergeData({ entries: [r.entry], deleted: [] }, { entries: [], deleted: [tombstone('a', deletedAt)] }, NOW);
  assert.deepEqual(merged.entries.map((x) => x.id), ['a']);
});

test('restoring an unknown id changes nothing', () => {
  const trash = addToTrash([], e('a'), NOW);
  const r = restoreFromTrash(trash, 'zzz', NOW);
  assert.equal(r.entry, null);
  assert.equal(r.trash.length, 1);
});

test('days left counts down to zero', () => {
  assert.equal(daysLeft(NOW, NOW), TRASH_DAYS);
  assert.equal(daysLeft(NOW - 29.5 * DAY, NOW), 1);
  assert.equal(daysLeft(NOW - 40 * DAY, NOW), 0);
});
