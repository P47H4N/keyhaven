import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maskUsername } from '../lib/mask.js';

test('usernames are masked for display', () => {
  assert.equal(maskUsername('rakib.hasan@gmail.com'), 'ra•••@gmail.com');
  assert.equal(maskUsername('a@x.com'), 'a•••@x.com');
  assert.equal(maskUsername('01711000123'), '•••123');
  assert.equal(maskUsername('+880 1711-000123'), '•••123');
  assert.equal(maskUsername('darkssc'), 'da•••');
  assert.equal(maskUsername('ab'), 'a••');
  assert.equal(maskUsername(''), '');
  // The full value never survives masking.
  assert.ok(!maskUsername('dwipach1').includes('pach1'));
});
