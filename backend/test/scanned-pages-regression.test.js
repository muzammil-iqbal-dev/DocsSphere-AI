const test = require('node:test');
const assert = require('node:assert/strict');
const { stripWatermarks, assessScan } = require('../src/services/scannedPages');
test('watermark-only text is rejected', () => { assert.equal(stripWatermarks('Scanned with CamScanner'), ''); assert.equal(assessScan({ text: 'CamScanner', confidence: 99 }).reliable, false); });
test('low confidence is withheld', () => { const r = assessScan({ text: 'one two three four', confidence: 20 }); assert.equal(r.text, ''); assert.equal(r.reliable, false); });
test('reliable ordinary text survives', () => { const r = assessScan({ text: 'one two three four', confidence: 90 }); assert.equal(r.text, 'one two three four'); assert.equal(r.reliable, true); });