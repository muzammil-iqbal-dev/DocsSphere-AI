const test = require('node:test');
const assert = require('node:assert/strict');
const { buildSourcesFromClaims } = require('../src/services/assistant/composer');

test('grounded content claim creates a complete authenticated document source link', () => {
  const source = buildSourcesFromClaims([{
    chunk_id: 'chunk-1',
    doc_id: 'document-1',
    page: 4,
    quote: 'Kleene closure and concatenation describe string patterns.',
  }], [{
    _id: 'chunk-1',
    docId: 'document-1',
    docName: 'Regular Languages Notes',
    pageNo: 4,
    chunkKind: 'content',
    textOriginal: 'Kleene closure and concatenation describe string patterns.',
  }]);

  assert.equal(source.length, 1);
  assert.deepEqual(source[0], {
    docId: 'document-1',
    name: 'Regular Languages Notes',
    page: 4,
    quote: 'Kleene closure and concatenation describe string patterns.',
    openUrl: '/api/documents/document-1/file',
  });
});

test('enrichment chunks cannot produce sources even if a malformed claim references them', () => {
  const source = buildSourcesFromClaims([{
    chunk_id: 'enrichment-1', doc_id: 'document-1', quote: 'Generated topic summary',
  }], [{
    _id: 'enrichment-1', docId: 'document-1', docName: 'Notes', pageNo: 1,
    chunkKind: 'enrichment', textOriginal: 'Generated topic summary',
  }]);
  assert.deepEqual(source, []);
});
