// v0.9: site password rules (passwordrules attribute, field lengths).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePasswordRules, rulesFor, generateWithRules, SITE_QUIRKS } from '../lib/pwrules.js';

test('parses Apple-style passwordrules', () => {
  const r = parsePasswordRules('minlength: 8; maxlength: 16; required: lower; required: upper; required: digit; required: [-_.]; allowed: [@]; max-consecutive: 2');
  assert.equal(r.minLength, 8);
  assert.equal(r.maxLength, 16);
  assert.equal(r.maxConsecutive, 2);
  assert.equal(r.required.length, 4);
  assert.equal(r.required[3], '-_.');
  assert.equal(r.allowed, '@');
  assert.equal(parsePasswordRules(''), null);
  assert.equal(parsePasswordRules('nonsense'), null);
  assert.equal(parsePasswordRules('maxlength: -3'), null);
  // "required: a, b" is one group (either one)
  assert.equal(parsePasswordRules('required: digit, [;]').required[0], '23456789;');
  assert.ok(parsePasswordRules('allowed: ascii-printable').allowed.includes('~'));
});

test('generated passwords keep the rules', () => {
  const rules = parsePasswordRules('minlength: 8; maxlength: 12; required: lower; required: upper; required: digit; required: [-_]; max-consecutive: 1');
  for (let i = 0; i < 200; i++) {
    const pw = generateWithRules(rules);
    assert.equal(pw.length, 12);
    assert.match(pw, /[a-z]/);
    assert.match(pw, /[A-Z]/);
    assert.match(pw, /[0-9]/);
    assert.match(pw, /[-_]/);
    assert.match(pw, /^[A-Za-z0-9_-]+$/);
    assert.doesNotMatch(pw, /(.)\1/);
  }
  const digitsOnly = parsePasswordRules('required: digit; maxlength: 6; minlength: 6');
  assert.match(generateWithRules(digitsOnly), /^[2-9]{6}$/);
});

test('field lengths shorten the default password; no rules = the normal generator', () => {
  assert.equal(generateWithRules(rulesFor({ maxLength: 16 })).length, 16);
  assert.equal(generateWithRules(rulesFor({ minLength: 24 })).length, 24);
  assert.equal(generateWithRules(rulesFor({})).length, 20);
  assert.equal(generateWithRules(null, { length: 18 }).length, 18);
  // the attribute wins over lengths only where it says something stricter
  const r = rulesFor({ attribute: 'maxlength: 30; required: digit', maxLength: 10 });
  assert.equal(r.maxLength, 10);
});

test('site quirks apply to the site and its subdomains', () => {
  SITE_QUIRKS['quirky.example'] = 'maxlength: 10; required: digit';
  try {
    assert.equal(rulesFor({ host: 'login.quirky.example' }).maxLength, 10);
    assert.equal(rulesFor({ host: 'www.quirky.example' }).maxLength, 10);
    assert.equal(rulesFor({ host: 'notquirky.example' }).maxLength, undefined);
    assert.equal(rulesFor({ host: 'quirky.example', attribute: 'maxlength: 14' }).maxLength, 14);
  } finally {
    delete SITE_QUIRKS['quirky.example'];
  }
});
