// Unit & Integration Tests for Qdrant Vector Store Provider, Fallback & Health Probe
process.env.NODE_ENV = 'test';

const dns = require('dns');
dns.setDefaultResultOrder('ipv4first');
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const mongoose = require('mongoose');
require('dotenv').config();

const User = require('../src/models/User');
const Document = require('../src/models/Document');
const Chunk = require('../src/models/Chunk');
const ragConfig = require('../src/config/ragConfig');
const HybridSearchService = require('../src/services/hybridSearchService');
const {
  getVectorStoreProvider,
  resetVectorStoreProviderCache,
  AtlasVectorStoreProvider,
  ResilientQdrantProvider,
} = require('../src/providers/vectorStoreProvider');
const { QdrantVectorStoreProvider, pointId } = require('../src/providers/qdrantVectorStore');
const app = require('../src/server');

function normalizedUnitVector(seed = 0, dim = ragConfig.embedding.dimension) {
  const vec = new Array(dim).fill(0);
  vec[seed % dim] = 1;
  return vec;
}

describe('Qdrant Vector Store Provider, Factory Fallback & Health Suite', async () => {
  let qdrantAvailable = false;
  let testServer = null;
  let healthBaseUrl = '';
  let userAId;
  let userBId;
  let docA;
  let docB;

  const originalEnvStore = process.env.RAG_VECTOR_STORE;
  const originalEnvUrl = process.env.QDRANT_URL;
  const originalApiKey = process.env.QDRANT_API_KEY;
  const originalCollection = process.env.QDRANT_COLLECTION;
  const testCollection = `docsphere_test_${Date.now()}`;

  before(async () => {
    if (mongoose.connection.readyState === 0) {
      await mongoose.connect(process.env.MONGODB_URI, { family: 4 });
    }

    const probe = new QdrantVectorStoreProvider({ timeout: 8000 });
    try {
      await probe.ping();
      qdrantAvailable = true;
    } catch (_e) {
      qdrantAvailable = false;
    }

    const uniq = Date.now();
    const userA = await User.create({
      fullName: 'Qdrant Owner A',
      email: `qdrant.a.${uniq}@example.com`,
      password: 'Password123!',
      role: 'Owner',
    });
    const userB = await User.create({
      fullName: 'Qdrant Owner B',
      email: `qdrant.b.${uniq}@example.com`,
      password: 'Password123!',
      role: 'Owner',
    });
    userAId = userA._id;
    userBId = userB._id;

    docA = await Document.create({
      userId: userAId,
      name: 'User A Passport',
      originalName: 'passport_a.pdf',
      filePath: 'uploads/test-a.pdf',
      mimeType: 'application/pdf',
      size: 512,
      category: 'Identity',
      type: 'Passport',
      status: 'Ready',
      text: 'Passport for Owner A expiring 2030-05-01.',
    });

    docB = await Document.create({
      userId: userBId,
      name: 'User B Confidential Tax Return',
      originalName: 'tax_b.pdf',
      filePath: 'uploads/test-b.pdf',
      mimeType: 'application/pdf',
      size: 512,
      category: 'Finance',
      type: 'Tax Return',
      status: 'Ready',
      text: 'Confidential tax return belonging strictly to Owner B.',
    });

    testServer = http.createServer(app);
    await new Promise((resolve) => {
      testServer.listen(0, () => {
        healthBaseUrl = `http://127.0.0.1:${testServer.address().port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (originalEnvStore === undefined) delete process.env.RAG_VECTOR_STORE;
    else process.env.RAG_VECTOR_STORE = originalEnvStore;
    if (originalEnvUrl === undefined) delete process.env.QDRANT_URL;
    else process.env.QDRANT_URL = originalEnvUrl;
    if (originalApiKey === undefined) delete process.env.QDRANT_API_KEY;
    else process.env.QDRANT_API_KEY = originalApiKey;
    if (originalCollection === undefined) delete process.env.QDRANT_COLLECTION;
    else process.env.QDRANT_COLLECTION = originalCollection;
    resetVectorStoreProviderCache();

    if (qdrantAvailable) {
      try {
        const q = new QdrantVectorStoreProvider({ collection: testCollection, timeout: 3000 });
        await q.client.deleteCollection(testCollection).catch(() => {});
      } catch (_e) {}
    }

    if (userAId || userBId) {
      await Chunk.deleteMany({ userId: { $in: [userAId, userBId].filter(Boolean) } });
      await Document.deleteMany({ userId: { $in: [userAId, userBId].filter(Boolean) } });
      await User.deleteMany({ _id: { $in: [userAId, userBId].filter(Boolean) } });
    }
    if (testServer) {
      await new Promise((resolve) => testServer.close(resolve));
    }
    await mongoose.connection.close();
  });

  test('pointId produces deterministic RFC-4122-shaped UUID from docId/docVersion/chunkIndex', () => {
    const id1 = pointId('doc123', 1, 0);
    const id2 = pointId('doc123', 1, 0);
    const id3 = pointId('doc123', 2, 0);
    assert.equal(id1, id2);
    assert.notEqual(id1, id3);
    assert.match(id1, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });

  test('getVectorStoreProvider returns cached singleton instances (never new per call)', () => {
    resetVectorStoreProviderCache();
    process.env.RAG_VECTOR_STORE = 'atlas';
    const a1 = getVectorStoreProvider();
    const a2 = getVectorStoreProvider();
    assert.strictEqual(a1, a2);
    assert.ok(a1 instanceof AtlasVectorStoreProvider);

    resetVectorStoreProviderCache();
    process.env.RAG_VECTOR_STORE = 'qdrant';
    const q1 = getVectorStoreProvider();
    const q2 = getVectorStoreProvider();
    assert.strictEqual(q1, q2);
    assert.ok(q1 instanceof ResilientQdrantProvider);
  });

  test('Qdrant down logs ONE warning and transparently falls back to AtlasVectorStoreProvider', async () => {
    resetVectorStoreProviderCache();
    process.env.RAG_VECTOR_STORE = 'qdrant';
    process.env.QDRANT_URL = 'http://127.0.0.1:19999'; // Unreachable port
    delete process.env.QDRANT_API_KEY;

    let warnings = 0;
    const origWarn = console.warn;
    console.warn = (...args) => {
      if (String(args[0]).includes('[VectorStore] Qdrant unavailable')) {
        warnings += 1;
      }
    };

    try {
      const provider = getVectorStoreProvider();
      const vec = normalizedUnitVector(3);

      await provider.upsertChunks([
        {
          userId: userAId,
          docId: docA._id,
          docVersion: 1,
          docName: docA.name,
          docType: docA.type,
          category: docA.category,
          hidden: false,
          deleted: false,
          chunkIndex: 0,
          pageNo: 1,
          textOriginal: docA.text,
          textNormalized: docA.text.toLowerCase(),
          ocrConfidence: 98,
          keywords: ['passport', 'expiring', '2030'],
          embeddingModel: ragConfig.embedding.model,
          embeddingDim: ragConfig.embedding.dimension,
          embedding: vec,
        },
      ]);

      // Call searchDense twice while Qdrant is unreachable
      const r1 = await provider.searchDense(vec, { userId: userAId, hidden: false, deleted: false }, 5);
      const r2 = await provider.searchDense(vec, { userId: userAId, hidden: false, deleted: false }, 5);

      assert.equal(warnings, 1, 'Should emit only ONE Qdrant fallback warning');
      assert.ok(r1.length >= 1 && r1[0].chunk.docName === 'User A Passport');
      assert.ok(r2.length >= 1 && r2[0].score > 0.99);

      // Verify user isolation on fallback path too
      const otherHits = await provider.searchDense(vec, { userId: userBId, hidden: false, deleted: false }, 5);
      assert.equal(otherHits.length, 0);

      // Verify flag update & deletion on Atlas fallback don't throw
      await provider.setDocumentFlags(docA._id, userAId, { hidden: true });
      await provider.deleteDocumentChunks(docA._id, userAId);
    } finally {
      console.warn = origWarn;
      if (originalEnvUrl === undefined) delete process.env.QDRANT_URL;
      else process.env.QDRANT_URL = originalEnvUrl;
      if (originalApiKey === undefined) delete process.env.QDRANT_API_KEY;
      else process.env.QDRANT_API_KEY = originalApiKey;
      resetVectorStoreProviderCache();
    }
  });

  test('QdrantVectorStoreProvider adapts .query() results into HybridSearchService-compatible chunk shape', async () => {
    const provider = new QdrantVectorStoreProvider({ url: 'http://127.0.0.1:6333', apiKey: '' });
    provider._ready = Promise.resolve();
    provider.client = {
      query: async () => ({
        points: [
          {
            id: '11111111-2222-3333-4444-555555555555',
            score: 0.91234,
            payload: {
              userId: String(userAId),
              docId: String(docA._id),
              docVersion: 1,
              chunkIndex: 0,
              pageNo: 1,
              hidden: false,
              deleted: false,
              docName: 'User A Passport',
              category: 'Identity',
              docType: 'Passport',
              textOriginal: 'Passport for Owner A expiring 2030-05-01.',
              ocrConfidence: 99,
            },
          },
        ],
      }),
    };

    const hits = await provider.searchDense(normalizedUnitVector(1), { userId: userAId }, 5);
    assert.equal(hits.length, 1);
    assert.equal(hits[0].score, 0.9123);
    assert.equal(hits[0].chunk._id, '11111111-2222-3333-4444-555555555555');
    assert.equal(hits[0].chunk.docId, String(docA._id));
    assert.equal(hits[0].chunk.docName, 'User A Passport');
    assert.equal(hits[0].chunk.category, 'Identity');
    assert.equal(hits[0].chunk.docType, 'Passport');
    assert.equal(hits[0].chunk.pageNo, 1);
    assert.equal(hits[0].chunk.textOriginal, 'Passport for Owner A expiring 2030-05-01.');

    // Verify HybridSearchService RRF works unchanged with this shape
    const merged = HybridSearchService.reciprocalRankFusion([
      hits.map((d, idx) => ({ id: d.chunk._id, item: { ...d.chunk, denseScore: d.score }, rank: idx })),
      [],
    ]);
    assert.equal(merged.length, 1);
    assert.equal(merged[0].item.docName, 'User A Passport');
  });

  test('GET /api/health reports API online and Qdrant ping result', async () => {
    const res = await fetch(`${healthBaseUrl}/api/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, 'online');
    assert.ok(body.vectorStore);
    assert.ok(['online', 'unavailable'].includes(body.vectorStore.qdrant));
  });

  test('Real Qdrant integration: upsert, user isolation, hidden flag filtering, and permanent delete', async (t) => {
    if (!qdrantAvailable) {
      t.skip('Qdrant server is not reachable on QDRANT_URL (start with: docker compose up -d qdrant)');
      return;
    }

    resetVectorStoreProviderCache();
    process.env.RAG_VECTOR_STORE = 'qdrant';
    process.env.QDRANT_COLLECTION = testCollection;

    const provider = new QdrantVectorStoreProvider({ collection: testCollection });
    const vecA = normalizedUnitVector(0);
    const vecB = normalizedUnitVector(0); // Intentionally identical vector to prove metadata filter isolation

    await provider.upsertChunks([
      {
        userId: userAId,
        docId: docA._id,
        docVersion: 1,
        docName: docA.name,
        docType: docA.type,
        category: docA.category,
        hidden: false,
        deleted: false,
        chunkIndex: 0,
        pageNo: 1,
        textOriginal: docA.text,
        textNormalized: docA.text.toLowerCase(),
        ocrConfidence: 98,
        keywords: ['passport', '2030'],
        embeddingModel: ragConfig.embedding.model,
        embeddingDim: ragConfig.embedding.dimension,
        embedding: vecA,
      },
      {
        userId: userBId,
        docId: docB._id,
        docVersion: 1,
        docName: docB.name,
        docType: docB.type,
        category: docB.category,
        hidden: false,
        deleted: false,
        chunkIndex: 0,
        pageNo: 1,
        textOriginal: docB.text,
        textNormalized: docB.text.toLowerCase(),
        ocrConfidence: 99,
        keywords: ['tax', 'confidential'],
        embeddingModel: ragConfig.embedding.model,
        embeddingDim: ragConfig.embedding.dimension,
        embedding: vecB,
      },
    ]);

    // 1. User A only sees User A's document (never User B)
    const hitsA = await provider.searchDense(vecA, { userId: userAId, hidden: false, deleted: false }, 10);
    assert.equal(hitsA.length, 1);
    assert.equal(hitsA[0].chunk.docName, 'User A Passport');
    assert.equal(hitsA[0].chunk.userId, String(userAId));

    // 2. Hidden flag removes document from search, unhide restores it
    await provider.setDocumentFlags(docA._id, userAId, { hidden: true });
    const hiddenHits = await provider.searchDense(vecA, { userId: userAId, hidden: false, deleted: false }, 10);
    assert.equal(hiddenHits.length, 0);

    await provider.setDocumentFlags(docA._id, userAId, { hidden: false });
    const restoredHits = await provider.searchDense(vecA, { userId: userAId, hidden: false, deleted: false }, 10);
    assert.equal(restoredHits.length, 1);

    // 3. Permanent delete removes vectors from Qdrant & chunks from Mongo
    await provider.deleteDocumentChunks(docA._id, userAId);
    const deletedHits = await provider.searchDense(vecA, { userId: userAId, hidden: false, deleted: false }, 10);
    assert.equal(deletedHits.length, 0);
  });
});
