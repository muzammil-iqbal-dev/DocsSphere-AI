const test = require('node:test');
const assert = require('node:assert/strict');
const ChunkingService = require('../src/services/chunkingService');

test('chunks preserve Unicode, inherited metadata, page numbers, and page-local offsets', () => {
  const body = `${'Theory of Automata studies formal languages. '.repeat(24)}\nجدید عنوان`;
  const chunks = ChunkingService.createChunks({ _id: 'd1', userId: 'u1', name: 'Unicode', docVersion: 4, text: body, category: 'Research', type: 'Paper' }, [{ pageNo: 3, text: body }]);
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every((c) => c.pageNo === 3 && c.docVersion === 4 && c.category === 'Research'));
  assert.ok(chunks.some((c) => /جدید/u.test(c.textOriginal)));
  assert.ok(chunks.every((c) => c.charStart >= 0 && c.charEnd >= c.charStart));
  assert.ok(chunks.every((c) => c.textOriginal === body.slice(c.charStart, c.charEnd)));
  for (let i = 1; i < chunks.length; i++) {
    const overlap = chunks[i - 1].charEnd - chunks[i].charStart;
    assert.ok(overlap >= 0 && overlap <= 100);
  }
  assert.ok(chunks.every((c) => c.keywords.some((word) => /theory|automata/u.test(word))));
});

test('oversized punctuation-free blocks are bounded by configured long chunk size', () => {
  const text = 'الف '.repeat(600);
  const chunks = ChunkingService.createChunks({ _id: 'd2', userId: 'u1', name: 'Long', text });
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every((c) => c.textOriginal.length <= 800));
});
