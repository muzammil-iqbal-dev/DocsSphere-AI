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

test('Qdrant replacement stages vectors before Mongo and removes old vectors last', async () => {
  const provider = new QdrantVectorStoreProvider({ url: 'http://127.0.0.1:6333' });
  const calls = [];
  provider._ensureCollection = async () => {};
  provider.upsertPointsOnly = async () => { calls.push('vectors'); return 1; };
  provider._atlas.upsertChunks = async () => { calls.push('mongo'); };
  provider.cleanupObsoleteVersions = async () => { calls.push('cleanup'); };

  const result = await provider.upsertChunks([{ userId: 'owner', docId: 'doc', docVersion: 2 }]);
  assert.equal(result, 1);
  assert.deepEqual(calls, ['vectors', 'mongo', 'cleanup']);
});

test('Qdrant vector failure does not replace Mongo chunks or clean old vectors', async () => {
  const provider = new QdrantVectorStoreProvider({ url: 'http://127.0.0.1:6333' });
  const calls = [];
  provider._ensureCollection = async () => {};
  provider.upsertPointsOnly = async () => { throw new Error('vector write failed'); };
  provider._atlas.upsertChunks = async () => { calls.push('mongo'); };
  provider.cleanupObsoleteVersions = async () => { calls.push('cleanup'); };

  await assert.rejects(provider.upsertChunks([{ userId: 'owner', docId: 'doc', docVersion: 2 }]), /vector write failed/);
  assert.deepEqual(calls, []);
});

test('obsolete Qdrant version cleanup scopes deletion by owner and document', async () => {
  const provider = new QdrantVectorStoreProvider({ url: 'http://127.0.0.1:6333' });
  let request;
  provider._ensureCollection = async () => {};
  provider.client.delete = async (_collection, value) => { request = value; };

  await provider.cleanupObsoleteVersions([{ userId: 'owner-a', docId: 'doc-a', docVersion: 3 }]);
  assert.deepEqual(request.filter.must, [
    { key: 'userId', match: { value: 'owner-a' } },
    { key: 'docId', match: { value: 'doc-a' } },
  ]);
  assert.deepEqual(request.filter.must_not, [{ key: 'docVersion', match: { value: 3 } }]);
});
