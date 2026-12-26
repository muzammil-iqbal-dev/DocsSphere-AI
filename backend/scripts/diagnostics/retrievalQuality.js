#!/usr/bin/env node
/* Phase 2.6 — Retrieval quality: recall@k, dense vs BM25 vs RRF, Qdrant<->Mongo cross-check leakage test. */
const dns = require('dns');
dns.setDefaultResultOrder('ipv4first');
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
require('dotenv').config({ path: path.join(__dirname, '../../.env') });
const MiniSearch = require('minisearch');
const ChunkingService = require('../../src/services/chunkingService');
const { normalizeOcrText } = require('../../src/services/pageQuality');
const { getEmbeddingProvider } = require('../../src/providers/embeddingProvider');
const { getVectorStoreProvider, resetVectorStoreProviderCache } = require('../../src/providers/vectorStoreProvider');
const Chunk = require('../../src/models/Chunk');
const Document = require('../../src/models/Document');
const User = require('../../src/models/User');
const metrics = require('../../src/services/metricsService');
const { GOLDEN_DOCS } = require('./goldenDocs');
const { embedTextCached } = require('./embeddingCache');

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const key = argv[i].slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) out[key] = true;
      else { out[key] = next; i++; }
    }
  }
  return out;
}

function cosine(a, b) {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

const tokenize = (text) => (normalizeOcrText(text || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || []);

async function crossCheckLeakageTest(provider, modelInfo, queryVector, chunkEmbeddings) {
  const result = { attempted: false, vectorStore: process.env.RAG_VECTOR_STORE || 'atlas' };
  if (process.env.RAG_VECTOR_STORE !== 'qdrant') {
    result.skipped = 'RAG_VECTOR_STORE is not qdrant; cross-check is Qdrant-specific';
    return result;
  }
  try {
    result.attempted = true;
    if (mongoose.connection.readyState === 0) await mongoose.connect(process.env.MONGODB_URI, { family: 4 });
    resetVectorStoreProviderCache();
    metrics.reset();
    const user = await User.create({ fullName: 'CrossCheck Diag', email: `diag_cc_${Date.now()}@example.com`, password: 'Password123!', role: 'Owner' });
    const doc = await Document.create({ userId: user._id, name: 'Diag CrossCheck Doc', originalName: 'diag.pdf', filePath: 'uploads/diag.pdf', mimeType: 'application/pdf', size: 100, status: 'Ready', category: 'Other', type: 'Document' });
    const providerVS = getVectorStoreProvider();
    const chunks = chunkEmbeddings.map((emb, idx) => ({
      _id: new mongoose.Types.ObjectId(),
      userId: user._id, docId: doc._id, docVersion: 1, docName: doc.name, docType: 'Document', category: 'Other',
      hidden: false, deleted: false, chunkIndex: idx, pageNo: 1, charStart: 0, charEnd: 120,
      textOriginal: 'Diag cross-check chunk text for stale flag leakage verification. Passport A982341 valid until April 18, 2029.',
      textNormalized: 'diag cross-check chunk text for stale flag leakage verification passport a982341 valid until april 18 2029',
      language: 'en', ocrConfidence: 99, keywords: ['passport'], topics: [], subjectArea: '', chunkKind: 'content',
      embeddingModel: modelInfo.model, embeddingDim: modelInfo.dimension, embedding: emb, contentHash: `diag-${idx}`,
    }));
    await providerVS.upsertChunks(chunks);
    const filter = { userId: user._id, hidden: false, deleted: false, embeddingModel: modelInfo.model, embeddingDim: modelInfo.dimension };
    const before = await providerVS.searchDense(queryVector, filter, 10);
    result.baselineHits = before.length;

    // Simulate stale Qdrant flag: hide chunks in Mongo only (Qdrant payload still hidden=false)
    await Chunk.updateMany({ docId: doc._id, userId: user._id }, { $set: { hidden: true } });
    const afterHide = await providerVS.searchDense(queryVector, filter, 10);
    result.hiddenStaleHitsLeaked = afterHide.length;

    // Simulate stale deleted flag
    await Chunk.updateMany({ docId: doc._id, userId: user._id }, { $set: { hidden: false, deleted: true } });
    const afterDelete = await providerVS.searchDense(queryVector, filter, 10);
    result.deletedStaleHitsLeaked = afterDelete.length;

    // Restore and verify active hits work again
    await Chunk.updateMany({ docId: doc._id, userId: user._id }, { $set: { hidden: false, deleted: false } });
    const afterRestore = await providerVS.searchDense(queryVector, filter, 10);
    result.restoredHits = afterRestore.length;
    result.qdrantMongoMismatchCount = metrics.snapshot().qdrant_mongo_mismatch_count;
    result.staleFlagLeakageRatePct = Number((((result.hiddenStaleHitsLeaked + result.deletedStaleHitsLeaked) / Math.max(1, result.baselineHits + result.hiddenStaleHitsLeaked + result.deletedStaleHitsLeaked)) * 100).toFixed(2));

    await providerVS.deleteDocumentChunks(doc._id, user._id).catch(() => {});
    await Chunk.deleteMany({ docId: doc._id, userId: user._id }).catch(() => {});
    await Document.deleteOne({ _id: doc._id }).catch(() => {});
    await User.deleteOne({ _id: user._id }).catch(() => {});
    await mongoose.connection.close().catch(() => {});
    return result;
  } catch (err) {
    result.error = err.message || 'cross_check_test_failed';
    await mongoose.connection.close().catch(() => {});
    return result;
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const outputPath = args.output ? path.resolve(process.cwd(), args.output) : null;
  const provider = getEmbeddingProvider();
  const modelInfo = provider.getModelInfo();
  const queries = JSON.parse(fs.readFileSync(path.join(__dirname, '../../test/fixtures/golden_queries.json'), 'utf8'));
  const docs = GOLDEN_DOCS.filter((d) => !d.hidden);

  const chunks = [];
  for (const doc of docs) {
    const docChunks = ChunkingService.createChunks({ _id: `d-${doc.name}`, userId: 'diag', name: doc.name, ...doc });
    for (const ch of docChunks) {
      const embText = ChunkingService.buildEmbeddingText(ch, doc);
      const vector = await embedTextCached(provider, embText, { isQuery: false });
      chunks.push({ docName: doc.name, doc, textOriginal: ch.textOriginal, textNormalized: ch.textNormalized, vector });
    }
  }

  const ms = new MiniSearch({ idField: 'id', fields: ['text', 'docName'], tokenize, searchOptions: { fuzzy: 0.2, prefix: true, boost: { docName: 2 } } });
  ms.addAll(chunks.map((c, idx) => ({
    id: String(idx),
    text: [c.textNormalized, c.docName, c.doc.summary || '', c.doc.subjectArea || '', (c.doc.topics || []).join(' '), (c.doc.concepts || []).join(' ')].join(' '),
    docName: c.docName,
  })));

  const rankDocs = (scoresByDoc) => Object.entries(scoresByDoc).sort((a, b) => b[1] - a[1]).map(([name]) => name);
  const denseTopDocs = (qVec) => {
    const maxByDoc = {};
    for (const c of chunks) maxByDoc[c.docName] = Math.max(maxByDoc[c.docName] || -1, cosine(qVec, c.vector));
    return rankDocs(maxByDoc);
  };
  const bm25TopDocs = (query) => {
    const maxByDoc = {};
    for (const hit of ms.search(query)) {
      const c = chunks[Number(hit.id)];
      if (!c) continue;
      maxByDoc[c.docName] = Math.max(maxByDoc[c.docName] || 0, hit.score);
    }
    return rankDocs(maxByDoc);
  };
  const rrfDocs = (lists, weights, k = 60) => {
    const scores = {};
    lists.forEach((list, li) => list.forEach((docName, rank) => {
      scores[docName] = (scores[docName] || 0) + (weights[li] || 1) / (k + rank + 1);
    }));
    return rankDocs(scores);
  };

  const evalQueries = queries.filter((q) => q.expected_docs && q.expected_docs.length > 0);
  const perMode = { dense: { hit5: 0, hit3: 0, top1: 0 }, bm25: { hit5: 0, hit3: 0, top1: 0 }, rrf: { hit5: 0, hit3: 0, top1: 0 } };
  const queryRows = [];
  let passportQVec = null;

  for (const row of evalQueries) {
    const qVec = await embedTextCached(provider, row.question, { isQuery: true });
    if (!passportQVec) passportQVec = qVec;
    const dense = denseTopDocs(qVec);
    const bm25 = bm25TopDocs(row.question);
    const fused = rrfDocs([dense, bm25], [1.8, 0.08]);
    const matches = (list, rank) => row.expected_docs.some((exp) => (list[rank] || '').toLowerCase().includes(exp.toLowerCase()));
    const rowOut = { id: row.id, question: row.question, expected: row.expected_docs, denseTop5: dense.slice(0, 5), bm25Top5: bm25.slice(0, 5), rrfTop5: fused.slice(0, 5) };
    for (const [mode, list] of [['dense', dense], ['bm25', bm25], ['rrf', fused]]) {
      if (matches(list, 0)) perMode[mode].top1++;
      if ([0, 1, 2].some((i) => matches(list, i))) perMode[mode].hit3++;
      if ([0, 1, 2, 3, 4].some((i) => matches(list, i))) perMode[mode].hit5++;
    }
    queryRows.push(rowOut);
  }
  const n = Math.max(1, evalQueries.length);
  const recallSummary = {};
  for (const mode of ['dense', 'bm25', 'rrf']) {
    recallSummary[mode] = {
      recallAt5Pct: Number(((perMode[mode].hit5 / n) * 100).toFixed(2)),
      recallAt3Pct: Number(((perMode[mode].hit3 / n) * 100).toFixed(2)),
      top1AccuracyPct: Number(((perMode[mode].top1 / n) * 100).toFixed(2)),
    };
  }
  const rrfHelps = recallSummary.rrf.recallAt5Pct >= Math.max(recallSummary.dense.recallAt5Pct, recallSummary.bm25.recallAt5Pct);

  const leakage = await crossCheckLeakageTest(provider, modelInfo, passportQVec, chunks.slice(0, 2).map((c) => c.vector));

  const summary = {
    generatedAt: new Date().toISOString(),
    embeddingModel: modelInfo,
    queriesEvaluated: evalQueries.length,
    recall: {
      kValues: [3, 5, 10, 20],
      note: 'Doc-level metric on golden corpus (11 active docs, 1 hidden). Recall@10/@20 equals recall@5 because the golden library has <=11 docs.',
      denseOnly: recallSummary.dense,
      bm25Only: recallSummary.bm25,
      rrfFused: recallSummary.rrf,
      rrfOutperformsBestSingleMethod: rrfHelps,
      rrfRecommendation: rrfHelps ? 'Keep RRF fusion (matches or beats dense-only and BM25-only).' : 'RRF did not outperform the best single method; re-tune weights or review BM25 garbage false positives.',
    },
    qdrantMongoCrossCheck: leakage,
    mismatchedQueries: queryRows.filter((r) => !r.rrfTop5.some((d) => r.expected.some((e) => d.toLowerCase().includes(e.toLowerCase())))),
  };

  console.log(`Retrieval quality: queries=${evalQueries.length} dense@5=${recallSummary.dense.recallAt5Pct}% bm25@5=${recallSummary.bm25.recallAt5Pct}% rrf@5=${recallSummary.rrf.recallAt5Pct}% rrfHelps=${rrfHelps}`);
  console.log(`Cross-check leakage: baselineHits=${leakage.baselineHits} hiddenLeaked=${leakage.hiddenStaleHitsLeaked} deletedLeaked=${leakage.deletedStaleHitsLeaked} leakageRate=${leakage.staleFlagLeakageRatePct}%`);
  if (outputPath) {
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, JSON.stringify(summary, null, 2), 'utf8');
    console.log(`Wrote ${outputPath}`);
  }
  if (mongoose.connection.readyState !== 0) await mongoose.connection.close().catch(() => {});
}

main().catch(async (err) => { console.error('[retrievalQuality]', err); await mongoose.connection.close().catch(() => {}); process.exit(1); });
