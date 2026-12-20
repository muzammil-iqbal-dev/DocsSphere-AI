const test = require('node:test');
const assert = require('node:assert/strict');
const { sampleDocumentText } = require('../src/services/semanticMetadataService');

test('metadata sampling retains representative sections across long documents', () => {
  const text = `${'BEGIN '.repeat(500)}\n${'MIDDLE '.repeat(500)}\n${'ENDING '.repeat(500)}`;
  const sampled = sampleDocumentText(text, 600);
  assert.ok(sampled.includes('BEGIN'));
  assert.ok(sampled.includes('MIDDLE'));
  assert.ok(sampled.includes('ENDING'));
  assert.ok(sampled.length <= 800); // section labels add a small bounded overhead
});

test('metadata sampling leaves short documents intact', () => {
  assert.equal(sampleDocumentText('Short extracted text', 100), 'Short extracted text');
});
