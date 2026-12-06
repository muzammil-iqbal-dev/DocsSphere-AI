const test = require('node:test');
const assert = require('node:assert/strict');
const ragConfig = require('../src/config/ragConfig');
const { QdrantVectorStoreProvider } = require('../src/providers/qdrantVectorStore');

test('Qdrant rejects vectors with wrong dimensions or non-finite values', () => {
  const provider = new QdrantVectorStoreProvider({ url: 'http://127.0.0.1:6333' });
  const base = { docId: 'doc', userId: 'owner', chunkIndex: 0, embedding: new Array(ragConfig.embedding.dimension).fill(0.1) };
  assert.throws(() => provider._buildPoints([{ ...base, embedding: [0.1] }]), /invalid embeddings/i);
  const nonFinite = new Array(ragConfig.embedding.dimension).fill(0.1);
  nonFinite[3] = Number.NaN;
  assert.throws(() => provider._buildPoints([{ ...base, embedding: nonFinite }]), /invalid embeddings/i);
});

test('existing Qdrant collection receives missing payload indexes and dimension mismatch is rejected', async () => {
  const provider = new QdrantVectorStoreProvider({ url: 'http://127.0.0.1:6333' });
  const indexed = [];
  provider.client = {
    getCollections: async () => ({ collections: [{ name: provider.collection }] }),
    getCollection: async () => ({ config: { params: { vectors: { size: ragConfig.embedding.dimension, distance: 'Cosine' } } } }),
    createPayloadIndex: async (_collection, index) => indexed.push(index.field_name),
  };
  await provider._ensureCollection();
  for (const field of ['docVersion', 'embeddingModel', 'chunkKind', 'language', 'subjectArea']) assert.ok(indexed.includes(field));

  const incompatible = new QdrantVectorStoreProvider({ url: 'http://127.0.0.1:6333' });
  incompatible.client = {
    getCollections: async () => ({ collections: [{ name: incompatible.collection }] }),
    getCollection: async () => ({ config: { params: { vectors: { size: ragConfig.embedding.dimension + 1 } } } }),
  };
  await assert.rejects(incompatible._ensureCollection(), /vector dimension/i);
});
