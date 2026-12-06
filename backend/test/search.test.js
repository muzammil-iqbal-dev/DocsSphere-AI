// Unit & Integration Tests for Module 03: Smart Search & AI Assistant (UC08, UC12, UC13)
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
require('dotenv').config();

const User = require('../src/models/User');
const Document = require('../src/models/Document');
const Chunk = require('../src/models/Chunk');
const DocumentFact = require('../src/models/DocumentFact');
const SearchService = require('../src/services/searchService');
const ChunkingService = require('../src/services/chunkingService');
const FactsService = require('../src/services/factsService');
const { getEmbeddingProvider } = require('../src/providers/embeddingProvider');
const { getVectorStoreProvider } = require('../src/providers/vectorStoreProvider');
const express = require('express');
const http = require('http');
const authRoutes = require('../src/routes/authRoutes');
const documentRoutes = require('../src/routes/documentRoutes');
const searchRoutes = require('../src/routes/searchRoutes');

let BASE_URL = 'http://localhost:5000/api';
let testServer = null;

describe('Module 03 — Smart Search & AI Assistant Test Suite', () => {
  let ownerToken;
  let ownerId;
  let otherOwnerToken;
  let otherOwnerId;
  let testDoc1;
  let testDoc2;

  before(async () => {
    if (mongoose.connection.readyState === 0) {
      await mongoose.connect(process.env.MONGODB_URI);
    }

    // Spin up an internal test server so test suite is 100% self-contained
    const app = express();
    app.use(express.json());
    app.use('/api/auth', authRoutes);
    app.use('/api/documents', documentRoutes);
    app.use('/api/search', searchRoutes);

    testServer = http.createServer(app);
    await new Promise((resolve) => {
      testServer.listen(0, () => {
        const port = testServer.address().port;
        BASE_URL = `http://127.0.0.1:${port}/api`;
        resolve();
      });
    });

    // Create primary owner
    const unique = Date.now();
    const owner = await User.create({
      fullName: 'Search Test Owner',
      email: `search.owner.${unique}@example.com`,
      password: 'Password123!',
      role: 'Owner',
    });
    ownerId = owner._id;
    ownerToken = jwt.sign(
      { id: owner._id, role: owner.role, tv: owner.tokenVersion || 0 },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );

    // Create secondary owner for isolation test
    const otherOwner = await User.create({
      fullName: 'Other Search Owner',
      email: `other.owner.${unique}@example.com`,
      password: 'Password123!',
      role: 'Owner',
    });
    otherOwnerId = otherOwner._id;
    otherOwnerToken = jwt.sign(
      { id: otherOwner._id, role: otherOwner.role, tv: otherOwner.tokenVersion || 0 },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );

    // Seed test documents with UC08 chunks
    const chunking1 = SearchService.prepareDocumentChunks(
      'Official Academic Transcript from Northbridge University. Bachelor of Science in Data Science completed with First Class Honours. Total GPA 3.89 on scale of 4.0.'
    );
    testDoc1 = await Document.create({
      userId: ownerId,
      name: 'Degree Academic Transcript',
      originalName: 'transcript.pdf',
      filePath: 'uploads/fake-transcript.pdf',
      mimeType: 'application/pdf',
      size: 1024,
      category: 'Academic',
      type: 'University Transcript',
      author: 'Northbridge University',
      status: 'Ready',
      text: 'Official Academic Transcript from Northbridge University. Bachelor of Science in Data Science completed with First Class Honours. Total GPA 3.89 on scale of 4.0.',
      summary: 'Data Science degree transcript with 3.89 GPA.',
      chunks: chunking1.chunks,
      searchIndex: chunking1.searchIndex,
    });

    const chunking2 = SearchService.prepareDocumentChunks(
      'International Passport issued by Ministry of Interior. Document Number A982341. Valid until April 18, 2029.'
    );
    testDoc2 = await Document.create({
      userId: ownerId,
      name: 'Official Passport',
      originalName: 'passport.pdf',
      filePath: 'uploads/fake-passport.pdf',
      mimeType: 'application/pdf',
      size: 2048,
      category: 'Identity',
      type: 'Passport',
      author: 'Ministry of Interior',
      status: 'Ready',
      expiry: new Date('2029-04-18'),
      text: 'International Passport issued by Ministry of Interior. Document Number A982341. Valid until April 18, 2029.',
      summary: 'Identity passport expiring in April 2029.',
      chunks: chunking2.chunks,
      searchIndex: chunking2.searchIndex,
    });
    // Index chunks and structured facts for UC08/UC12/UC13 standalone Chunk collection
    const embeddingProvider = getEmbeddingProvider();
    const vectorStoreProvider = getVectorStoreProvider();

    const chunks1 = ChunkingService.createChunks(testDoc1);
    for (const c of chunks1) {
      c.embedding = await embeddingProvider.embedDocument(ChunkingService.buildEmbeddingText(c));
      c.embeddingModel = embeddingProvider.getModelInfo().model;
      c.embeddingDim = embeddingProvider.getModelInfo().dimension;
    }
    await vectorStoreProvider.upsertChunks(chunks1);
    await FactsService.syncDocumentFacts(testDoc1, chunks1, 'ocr');

    const chunks2 = ChunkingService.createChunks(testDoc2);
    for (const c of chunks2) {
      c.embedding = await embeddingProvider.embedDocument(ChunkingService.buildEmbeddingText(c));
      c.embeddingModel = embeddingProvider.getModelInfo().model;
      c.embeddingDim = embeddingProvider.getModelInfo().dimension;
    }
    await vectorStoreProvider.upsertChunks(chunks2);
    await FactsService.syncDocumentFacts(testDoc2, chunks2, 'ocr');
  });

  after(async () => {
    if (ownerId) {
      await Document.deleteMany({ userId: { $in: [ownerId, otherOwnerId] } });
      await Chunk.deleteMany({ userId: { $in: [ownerId, otherOwnerId] } });
      await DocumentFact.deleteMany({ userId: { $in: [ownerId, otherOwnerId] } });
      await User.deleteMany({ _id: { $in: [ownerId, otherOwnerId] } });
    }
    if (testServer) {
      await new Promise((resolve) => testServer.close(resolve));
    }
    await mongoose.connection.close();
  });

  // ─── UC08: Prepare Document for Smart Search Tests ─────────────────────────
  describe('1. UC08: Prepare Document & Chunking Service', () => {
    test('splits text into semantic chunks and creates index keywords', () => {
      const text = 'First paragraph about personal tax invoice and accounting. Second paragraph detailing salary payment and employee contract terms.';
      const res = SearchService.prepareDocumentChunks(text);

      assert.ok(Array.isArray(res.chunks));
      assert.ok(res.chunks.length > 0);
      assert.ok(Array.isArray(res.searchIndex));
      assert.ok(res.searchIndex.includes('invoice') || res.searchIndex.includes('tax'));
    });

    test('reindex endpoint (POST /api/search/reindex/:id) updates document chunks', async () => {
      const res = await fetch(`${BASE_URL}/search/reindex/${testDoc1._id}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
        },
      });

      const body = await res.json();
      assert.equal(res.status, 200);
      assert.equal(body.success, true);
      assert.ok(body.chunkCount >= 1);
    });
  });

  // ─── UC12: Search Documents in Everyday Language Tests ─────────────────────
  describe('2. UC12: Natural Language Semantic Search', () => {
    test('rejects empty search query with 400 Bad Request', async () => {
      const res = await fetch(`${BASE_URL}/search`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify({ query: '   ' }),
      });

      const body = await res.json();
      assert.equal(res.status, 400);
      assert.equal(body.success, false);
      assert.match(body.message, /cannot be empty/i);
    });

    test('finds academic document with natural language phrase "studies and gpa"', async () => {
      const res = await fetch(`${BASE_URL}/search`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify({ query: 'studies and gpa' }),
      });

      const body = await res.json();
      assert.equal(res.status, 200);
      assert.equal(body.success, true);
      assert.ok(body.count >= 1);
      assert.equal(body.results[0].document.name, 'Degree Academic Transcript');
      assert.ok(body.results[0].matchingSnippet.length > 0);
    });

    test('finds passport with query "when does passport expire"', async () => {
      const res = await fetch(`${BASE_URL}/search`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify({ query: 'when does passport expire' }),
      });

      const body = await res.json();
      assert.equal(res.status, 200);
      assert.equal(body.success, true);
      assert.ok(body.count >= 1);
      assert.equal(body.results[0].document.name, 'Official Passport');
    });

    test('enforces user privacy: other owner gets zero search results', async () => {
      const res = await fetch(`${BASE_URL}/search`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${otherOwnerToken}`,
        },
        body: JSON.stringify({ query: 'passport' }),
      });

      const body = await res.json();
      assert.equal(res.status, 200);
      assert.equal(body.count, 0);
      assert.equal(body.results.length, 0);
    });
  });

  // ─── UC13: AI Assistant Question Answering Tests ───────────────────────────
  describe('3. UC13: AI Assistant Grounded Question Answering', () => {
    test('answers passport expiration with grounded citation and date', async () => {
      const res = await fetch(`${BASE_URL}/search/ask`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify({ question: 'When does my passport expire?' }),
      });

      const body = await res.json();
      assert.equal(res.status, 200);
      assert.equal(body.success, true);
      assert.ok(body.answer.includes('Official Passport'));
      assert.ok(body.answer.includes('2029'));
      assert.ok(body.sources.length >= 1);
      assert.equal(body.sources[0].name, 'Official Passport');
    });

    test('answers academic degree query grounded in transcript', async () => {
      const res = await fetch(`${BASE_URL}/search/ask`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify({ question: 'What is my university transcript GPA?' }),
      });

      const body = await res.json();
      assert.equal(res.status, 200);
      assert.equal(body.success, true);
      assert.ok(body.answer.includes('3.89') || body.answer.includes('Northbridge'));
      assert.equal(body.sources[0].name, 'Degree Academic Transcript');
    });

    test('UC13 Alt Flow 1.a: Rejects medical / tax advice with scope boundary warning', async () => {
      const res = await fetch(`${BASE_URL}/search/ask`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify({ question: 'Can you provide tax advice on my income?' }),
      });

      const body = await res.json();
      assert.equal(res.status, 200);
      assert.match(body.answer, /outside the scope|cannot provide/i);
      assert.equal(body.sources.length, 0);
    });

    test('UC13 Alt Flow 3.a: Informs owner when answer is not in documents instead of guessing', async () => {
      const res = await fetch(`${BASE_URL}/search/ask`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify({ question: 'What is the flight ticket booking number to Tokyo?' }),
      });

      const body = await res.json();
      assert.equal(res.status, 200);
      assert.match(body.answer, /could not find any information|can only answer from your verified documents/i);
    });
  });
});

