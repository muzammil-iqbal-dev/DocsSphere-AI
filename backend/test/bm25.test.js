const { test } = require('node:test');
const assert = require('node:assert/strict');

const { tokenize } = require('../src/services/bm25Index');

test('Unicode tokenizer supports Urdu and Roman Urdu', () => {
  assert.deepEqual(tokenize('پاسپورٹ نکال'), ['پاسپورٹ', 'نکال']);
  assert.deepEqual(tokenize('mere passport ki expiry'), ['mere', 'passport', 'ki', 'expiry']);
});
