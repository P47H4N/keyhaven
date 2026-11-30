// v0.9: the weekly security nudge.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NUDGE_EVERY_MS, NUDGE_STALE_MS, nudgeCounts, nudgeMessage } from '../lib/nudge.js';

const NOW = Date.UTC(2026, 10, 30);

test('counts keep only numbers from the report', () => {
  const c = nudgeCounts({ counts: { leaked: 1, hackedAfter: 1, weak: 5, reused: 0, old: 2, critical: 3 } }, NOW);
  assert.deepEqual(c, { at: NOW, leaked: 2, weak: 5, reused: 0, old: 2 });
  assert.deepEqual(nudgeCounts(null, NOW), { at: NOW, leaked: 0, weak: 0, reused: 0, old: 0 });
});

test('a nudge in Bangla and English, only when something needs fixing', () => {
  const counts = { at: NOW, leaked: 2, weak: 5, reused: 0, old: 0 };
  const bn = nudgeMessage(counts, { lang: 'bn', now: NOW });
  assert.match(bn.message, /২টা ফাঁস হওয়া, ৫টা দুর্বল/);
  const en = nudgeMessage(counts, { lang: 'en', now: NOW });
  assert.equal(en.message, '2 leaked, 5 weak passwords. Fixing them takes a few minutes.');
  assert.equal(en.button, 'Fix now');
  assert.equal(nudgeMessage({ at: NOW, weak: 1 }, { now: NOW }).message, '1 weak password. Fixing it takes a minute.'); // English by default, singular
  assert.equal(nudgeMessage({ at: NOW, leaked: 0, weak: 0, reused: 0, old: 0 }, { now: NOW }), null);
});

test('at most once a week, and never from stale counts', () => {
  const counts = { at: NOW, weak: 1 };
  assert.equal(nudgeMessage(counts, { now: NOW, lastNudgeAt: NOW - 2 * 86400000 }), null);
  assert.ok(nudgeMessage(counts, { now: NOW, lastNudgeAt: NOW - NUDGE_EVERY_MS }));
  assert.equal(nudgeMessage({ at: NOW - NUDGE_STALE_MS - 1, weak: 1 }, { now: NOW }), null);
  assert.equal(nudgeMessage(undefined, { now: NOW }), null);
});
