const { test } = require('node:test');
const assert = require('node:assert/strict');
const HybridSearchService = require('../src/services/hybridSearchService');

test('RRF keeps the highest dense score for an overlapping chunk', () => {
  const dense = [{ id: 'chunk-1', item: { _id: 'chunk-1', text: 'dense evidence', denseScore: 0.82 }, rank: 0 }];
  const bm25 = [{ id: 'chunk-1', item: { _id: 'chunk-1', text: 'bm25 result', denseScore: 0, bm25Score: 0.9 }, rank: 0 }];
  const merged = HybridSearchService.reciprocalRankFusion([dense, bm25]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].item.denseScore, 0.82);
  assert.equal(merged[0].item.bm25Score, 0.9);
  assert.equal(merged[0].item.text, 'dense evidence');
});
