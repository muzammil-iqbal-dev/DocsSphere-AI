const test = require('node:test');
const assert = require('node:assert/strict');
const { recognizeScan } = require('../src/services/scannedPages');
const { readHandwriting } = require('../src/services/handwritingService');
const sample = Buffer.from('test');
const weak = { text: 'bad', confidence: 7 };

test('printed text skips the vision provider', async () => {
  let called = false;
  const result = await recognizeScan(sample, { text: 'Read these printed words', confidence: 95 }, 5000, async () => { called = true; });
  assert.equal(called, false);
  assert.equal(result.reliable, true);
});

test('mixed handwriting and math remain a reviewable draft', async () => {
  const draft = 'حرکت اور قوت\nForce = mass × acceleration\nx² + y² = 25';
  const result = await recognizeScan(sample, weak, 5000, async () => draft);
  assert.deepEqual(result, { text: draft, confidence: 0, reliable: false });
});

test('offline or malformed vision output does not break the upload', async () => {
  for (const fn of [async () => { throw Error('offline'); }, async () => 'CamScanner']) {
    const result = await recognizeScan(sample, weak, 5000, fn);
    assert.equal(result.text, '');
    assert.equal(result.reliable, false);
  }
});

test('local vision transport encodes the image and reads structured text', async () => {
  const text = await readHandwriting(sample, 5000, async (url, options) => {
    assert.equal(new URL(url).hostname, '127.0.0.1');
    assert.equal(JSON.parse(options.body).messages[0].images[0], sample.toString('base64'));
    return { ok: true, json: async () => ({ message: { content: JSON.stringify({ text: 'Hello' }) } }) };
  });
  assert.equal(text, 'Hello');
});
