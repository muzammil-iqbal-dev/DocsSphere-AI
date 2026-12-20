// Comprehensive tests for DocSphereAI Intelligent Personal Document Assistant Upgrade
process.env.NODE_ENV = 'test';

const dns = require('dns');
dns.setDefaultResultOrder('ipv4first');
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
require('dotenv').config();

const User = require('../src/models/User');
const Document = require('../src/models/Document');
const Chunk = require('../src/models/Chunk');
const DocumentFact = require('../src/models/DocumentFact');
const ProcessingJob = require('../src/models/ProcessingJob');
const AssistantTurn = require('../src/models/AssistantTurn');
const ChunkingService = require('../src/services/chunkingService');
const FactsService = require('../src/services/factsService');
const VerificationService = require('../src/services/verificationService');
const {
  enqueueDocumentJob,
  cancelJobsForDocument,
  recoverStaleJobs,
} = require('../src/services/processingQueueService');
const { resetVectorStoreProviderCache } = require('../src/providers/vectorStoreProvider');
const app = require('../src/server');

describe('DocSphereAI Assistant Upgrade Suite', () => {
  let server;
  let baseUrl;
  let owner;
  let token;

  before(async () => {
    process.env.RAG_VECTOR_STORE = 'atlas';
    resetVectorStoreProviderCache();

    if (mongoose.connection.readyState === 0) {
      await mongoose.connect(process.env.MONGODB_URI, { family: 4 });
    }

    server = http.createServer(app);
    await new Promise((resolve) => {
      server.listen(0, () => {
        baseUrl = `http://127.0.0.1:${server.address().port}/api`;
        resolve();
      });
    });

    owner = await User.create({
      fullName: 'Upgrade Test Owner',
      email: `upgrade.owner.${Date.now()}@example.com`,
      password: 'Password123!',
      role: 'Owner',
    });
    token = jwt.sign({ id: owner._id, role: 'Owner', tv: 0 }, process.env.JWT_SECRET, { expiresIn: '1h' });
  });

  after(async () => {
    if (owner?._id) {
      await ProcessingJob.deleteMany({ userId: owner._id });
      await AssistantTurn.deleteMany({ userId: owner._id });
      await DocumentFact.deleteMany({ userId: owner._id });
      await Chunk.deleteMany({ userId: owner._id });
      await Document.deleteMany({ userId: owner._id });
      await User.deleteOne({ _id: owner._id });
    }
    if (server) await new Promise((resolve) => server.close(resolve));
    await mongoose.connection.close();
  });

  test('VerificationService never marks empty claims as verified', async () => {
    const res = await VerificationService.verifyGroundedAnswer(
      { answerable: true, answer_text: 'Some claim', claims: [] },
      owner._id,
      []
    );
    assert.equal(res.verified, false);
    assert.equal(res.verifiedResponse.answerable, false);
  });

  test('ChunkingService preserves zero ocrConfidence and tracks parentSection', () => {
    const doc = {
      _id: new mongoose.Types.ObjectId(),
      userId: owner._id,
      name: 'Scanned Lab',
      type: 'Lab Report',
      category: 'Other',
      ocrConfidence: 0,
      text: '# Blood Glucose Report\nFasting blood sugar is 98 mg/dL within normal range.',
    };
    const chunks = ChunkingService.createChunks(doc);
    assert.ok(chunks.length >= 1);
    assert.equal(chunks[0].ocrConfidence, 0);
    assert.equal(chunks[0].parentSection, 'Blood Glucose Report');
  });

  test('FactsService does not attach unrelated chunk when fact value is absent', async () => {
    const doc = await Document.create({
      userId: owner._id,
      name: 'Manual Expiry Only',
      originalName: 'manual.txt',
      filePath: 'uploads/manual.txt',
      mimeType: 'text/plain',
      size: 50,
      status: 'Ready',
      expiry: new Date('2028-05-01T00:00:00.000Z'),
      text: 'This document contains general notes without any dates inside the text.',
    });
    const chunks = ChunkingService.createChunks(doc);
    const savedChunks = await Chunk.insertMany(
      chunks.map((c) => ({ ...c, embeddingModel: 'test', embeddingDim: 768, embedding: new Array(768).fill(0.01) }))
    );
    const facts = await FactsService.syncDocumentFacts(doc, savedChunks, 'ocr');
    assert.equal(facts.length, 0);
  });

  test('ProcessingJob queue deduplicates jobs, recovers stale locks, and cancels on delete', async () => {
    const doc = await Document.create({
      userId: owner._id,
      name: 'Queued Doc',
      originalName: 'queued.txt',
      filePath: 'uploads/queued.txt',
      mimeType: 'text/plain',
      size: 40,
      status: 'Uploaded',
      processingStage: 'Queued',
      docVersion: 1,
    });

    const j1 = await enqueueDocumentJob({ userId: owner._id, docId: doc._id, docVersion: 1, autoTick: false });
    const j2 = await enqueueDocumentJob({ userId: owner._id, docId: doc._id, docVersion: 1, autoTick: false });
    assert.equal(String(j1._id), String(j2._id));

    // Simulate stale lock from server crash 5 minutes ago
    await ProcessingJob.updateOne(
      { _id: j1._id },
      { $set: { status: 'Running', lockedAt: new Date(Date.now() - 5 * 60 * 1000) } }
    );
    const recovered = await recoverStaleJobs();
    assert.ok(recovered >= 1);
    const afterRecover = await ProcessingJob.findById(j1._id).lean();
    assert.equal(afterRecover.status, 'Queued');

    // Cancel on delete
    await cancelJobsForDocument(doc._id);
    const afterCancel = await ProcessingJob.findById(j1._id).lean();
    assert.equal(afterCancel.status, 'Cancelled');
  });

  test('GET /api/documents/:id/status and POST /api/assistant/ask/stream work end-to-end', async () => {
    const pendingDoc = await Document.create({
      userId: owner._id,
      name: 'Uploading Report',
      originalName: 'report.pdf',
      filePath: 'uploads/report.pdf',
      mimeType: 'application/pdf',
      size: 120,
      status: 'Processing',
      processingStage: 'Understanding document',
    });

    const statusRes = await fetch(`${baseUrl}/documents/${pendingDoc._id}/status`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(statusRes.status, 200);
    const statusBody = await statusRes.json();
    assert.equal(statusBody.processingStage, 'Understanding document');

    const streamRes = await fetch(`${baseUrl}/assistant/ask/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ text: 'sugar wali report dikhao', conversationId: 'stream-test' }),
    });
    assert.equal(streamRes.status, 200);
    assert.match(streamRes.headers.get('content-type') || '', /text\/event-stream/);
    const sseText = await streamRes.text();
    assert.match(sseText, /event: stage/);
    assert.match(sseText, /event: final/);
    assert.match(sseText, /"type":"processing"/);
  });
});
