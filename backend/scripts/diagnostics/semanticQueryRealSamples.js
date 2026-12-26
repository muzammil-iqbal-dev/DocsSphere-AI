#!/usr/bin/env node
/**
 * Phase 2/3 real-sample semantic retrieval test.
 * Seeds the 9 real sample PDFs (from cached OCR extraction) into a temporary user's
 * Mongo + Qdrant library, runs assistant queries, and records grounded citations,
 * traces, fallbacks, latency, and not_found behavior. Cleans up temporary data afterwards.
 */
const dns = require('dns');
dns.setDefaultResultOrder('ipv4first');
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
require('dotenv').config({ path: path.join(__dirname, '../../.env') });

process.env.ASSISTANT_DEBUG = '1';

const User = require('../../src/models/User');
const Document = require('../../src/models/Document');
const Chunk = require('../../src/models/Chunk');
const DocumentFact = require('../../src/models/DocumentFact');
const AssistantTurn = require('../../src/models/AssistantTurn');
const PipelineTrace = require('../../src/models/PipelineTrace');
const ChunkingService = require('../../src/services/chunkingService');
const ClassifierService = require('../../src/services/classifierService');
const FactsService = require('../../src/services/factsService');
const metrics = require('../../src/services/metricsService');
const { getEmbeddingProvider } = require('../../src/providers/embeddingProvider');
const { getVectorStoreProvider, resetVectorStoreProviderCache } = require('../../src/providers/vectorStoreProvider');
const { runAssistant } = require('../../src/services/assistant/orchestrator');
const { getExtracted } = require('./extractionCache');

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

const QUERIES = [
  { id: 'urdu_exact', query: 'طالب علم کی غیر موجودگی کی ممکنہ وجوہات کیا ہو سکتی ہیں؟', expectedDoc: 'urdu_semantic_search_test.pdf', kind: 'urdu_script_exact' },
  { id: 'urdu_record', query: 'کمپیوٹر کے ذریعے اسکول کا کون سا ڈیٹا محفوظ کیا جا سکتا ہے؟', expectedDoc: 'urdu_semantic_search_test.pdf', kind: 'urdu_script_exact' },
  { id: 'urdu_roman', query: 'urdu document me digital education system ke bare me kya likha hai?', expectedDoc: 'urdu_semantic_search_test.pdf', kind: 'roman_urdu_semantic' },
  { id: 'urdu_english', query: 'What does the Urdu test document say about student fee and financial matters?', expectedDoc: 'urdu_semantic_search_test.pdf', kind: 'english_semantic' },
  { id: 'chem_hdl_vldl', query: 'HDL aur VLDL ka difference kya hai?', expectedDoc: 'HDL, VLDL.pdf', kind: 'roman_urdu_chemistry' },
  { id: 'chem_ketone', query: 'ketone bodies kya hote hain?', expectedDoc: 'Ketone Bodies.pdf', kind: 'roman_urdu_chemistry' },
  { id: 'chem_ldl', query: 'LDL cholesterol ke bare me batao', expectedDoc: 'LDL Cholesterol.pdf', kind: 'roman_urdu_chemistry' },
  { id: 'chem_fatty_acid', query: 'fatty acid oxidation notes dikhao', expectedDoc: 'Fatty Acid Oxi 2.pdf', kind: 'roman_urdu_chemistry' },
  { id: 'chem_glycolipids', query: 'glycolipids ke bare me batao', expectedDoc: 'Glycolipids.pdf', kind: 'roman_urdu_chemistry' },
  { id: 'chem_regulation', query: 'regulation of cholesterol and complex lipid notes dikhao', expectedDoc: 'regulation of cholesterol+ complex lipid.pdf', kind: 'mixed_chemistry' },
  { id: 'bio_feed_cycle', query: 'feed cycle notes explain karo', expectedDoc: 'feed cycle.pdf', kind: 'roman_urdu_biology' },
  { id: 'cs_compiler_parsing', query: 'compiler notes me parsing kya hai?', expectedDoc: 'compiler complete notes .pdf', kind: 'roman_urdu_cs' },
];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let activeUserId = null;
const activeDocIds = [];

async function cleanupTempUser(userId, docIds = []) {
  if (!userId) return;
  try {
    if (mongoose.connection.readyState === 1) {
      const vsCleanup = getVectorStoreProvider();
      for (const docId of docIds) {
        await vsCleanup.deleteDocumentChunks(docId, userId).catch(() => {});
      }
      await PipelineTrace.deleteMany({ userId }).catch(() => {});
      await AssistantTurn.deleteMany({ userId }).catch(() => {});
      await DocumentFact.deleteMany({ userId }).catch(() => {});
      await Chunk.deleteMany({ userId }).catch(() => {});
      await Document.deleteMany({ userId }).catch(() => {});
      await User.deleteOne({ _id: userId }).catch(() => {});
    }
  } catch (_) {}
}

async function cleanupStrayDiagnosticUsers() {
  const strays = await User.find({ email: /^real_samples_diag_/i }).select('_id').lean();
  for (const u of strays) {
    const docs = await Document.find({ userId: u._id }).select('_id').lean();
    await cleanupTempUser(u._id, docs.map((d) => String(d._id)));
  }
  if (strays.length) console.log(`Cleaned ${strays.length} stray diagnostic user(s) from a previous run`);
}

function mapPages(structuredPages) {
  return (structuredPages || []).map((p) => ({
    pageNo: p.index || 1,
    title: p.title || '',
    text: p.text || '',
    ocrLowQuality: p.ocrLowQuality === true,
    sourceQuality: p.sourceQuality || 'text_clean',
    isOcr: p.isOcr === true,
    quality: p.quality || null,
    flags: p.flags || [],
  }));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const outputPath = args.output ? path.resolve(process.cwd(), args.output) : null;
  const samplesDir = path.resolve(__dirname, '../../testdata/real_samples');
  const files = fs.readdirSync(samplesDir).filter((f) => /\.pdf$/i.test(f)).sort();
  if (mongoose.connection.readyState !== 1) await mongoose.connect(process.env.MONGODB_URI, { family: 4 });
  await cleanupStrayDiagnosticUsers();
  resetVectorStoreProviderCache();
  metrics.reset();
  const embedder = getEmbeddingProvider();
  const modelInfo = embedder.getModelInfo();
  const vs = getVectorStoreProvider();

  // Pace embedding calls to stay under the free-tier per-minute embedding quota (100 req/min).
  let embedWindowCount = 0;
  const pacedEmbed = async (fn) => {
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        if (embedWindowCount >= 80) {
          console.log('[Embedding] pacing 62s to respect 100 req/min quota...');
          await sleep(62000);
          embedWindowCount = 0;
        }
        embedWindowCount++;
        return await fn();
      } catch (e) {
        if (e && (e.status === 429 || /429|quota/i.test(e.message || ''))) {
          const m = (e.message || '').match(/retry in ([\d.]+)s/);
          const wait = Math.min(70, Math.max(5, Math.ceil(Number(m?.[1] || 30)) + 3));
          console.log(`[Embedding] 429 rate limit; waiting ${wait}s...`);
          await sleep(wait * 1000);
          embedWindowCount = 0;
          continue;
        }
        throw e;
      }
    }
    throw new Error('Embedding rate-limit retries exhausted');
  };
  // Pace only actual API calls (_embed is bypassed on in-memory/disk cache hits).
  const rawEmbedInternal = embedder._embed.bind(embedder);
  embedder._embed = (text, isQuery) => pacedEmbed(() => rawEmbedInternal(text, isQuery));

  const evalUser = await User.create({
    fullName: 'Real Samples Diagnostic User',
    email: `real_samples_diag_${Date.now()}@example.com`,
    password: 'Password123!',
    role: 'Owner',
  });
  activeUserId = evalUser._id;
  activeDocIds.length = 0;

  const seededDocs = [];
  const allChunks = [];
  for (const file of files) {
    const full = path.join(samplesDir, file);
    const extracted = await getExtracted(full);
    const pages = mapPages(extracted.structuredPages);
    const cls = ClassifierService.ensembleAnalyze({ text: extracted.text || '', originalName: file, name: file });
    const doc = await Document.create({
      userId: evalUser._id,
      name: file,
      originalName: file,
      filePath: `testdata/real_samples/${file}`,
      mimeType: 'application/pdf',
      size: fs.statSync(full).size,
      status: extracted.status || 'Ready',
      category: cls.category,
      type: cls.type || 'Document',
      text: extracted.text || '',
      pages: (extracted.structuredPages || []).map((p) => ({
        index: p.index || 1,
        title: p.title || '',
        text: p.text || '',
        edited: false,
        quality: p.quality || null,
        sourceQuality: p.sourceQuality || 'text_clean',
        ocrLowQuality: p.ocrLowQuality === true,
        isOcr: p.isOcr === true,
        flags: p.flags || [],
      })),
      ocrConfidence: extracted.confidence || 0,
      summary: extracted.text ? extracted.text.slice(0, 200) : '',
      docVersion: 1,
      classificationConfidence: cls.confidence,
      classificationEvidence: cls.evidence,
      classificationDocVersion: 1,
      classificationSource: cls.source,
    });
    activeDocIds.push(String(doc._id));
    const stats = {};
    const chunks = ChunkingService.createChunks(doc, pages, stats);
    for (const ch of chunks) {
      ch.embedding = await embedder.embedDocument(ChunkingService.buildEmbeddingText(ch, doc));
      ch.embeddingModel = modelInfo.model;
      ch.embeddingDim = modelInfo.dimension;
      allChunks.push(ch);
    }
    if (chunks.length) await FactsService.syncDocumentFacts(doc, chunks, 'ocr');
    seededDocs.push({
      file,
      documentId: String(doc._id),
      extractionStatus: extracted.status,
      extractionMode: pages.length && pages.every((p) => p.sourceQuality === 'text_clean') ? 'text_layer' : 'ocr',
      pages: pages.length,
      lowQualityPages: pages.filter((p) => p.ocrLowQuality).length,
      chunks: chunks.length,
      chunksDiscardedByQualityFilter: stats.stats?.discardedChunks || 0,
      category: cls.category,
      type: cls.type,
      confidence: cls.confidence,
      firstChunkPages: chunks.slice(0, 5).map((c) => ({ pageNo: c.pageNo, pageNumber: c.pageNumber, sectionTitle: c.sectionTitle, sourceQuality: c.sourceQuality })),
    });
  }
  await vs.upsertChunks(allChunks);
  console.log(`Seeded ${seededDocs.length} real docs, ${allChunks.length} chunks (embedding ${modelInfo.model})`);

  metrics.reset(); // measure query-time counters only
  const results = [];
  for (const q of QUERIES) {
    const t0 = Date.now();
    const res = await runAssistant({
      text: q.query,
      userId: evalUser._id,
      conversationId: `real-${q.id}-${Date.now()}`,
    });
    const latencyMs = Date.now() - t0;
    const trace = res.traceId
      ? await PipelineTrace.findOne({ traceId: res.traceId, userId: evalUser._id }).lean()
      : null;
    const sources = res.sources || [];
    const itemDocs = (res.items || []).map((it) => it.document && it.document.name).filter(Boolean);
    const returnedDocs = Array.from(new Set([...sources.map((s) => s.name), ...itemDocs]));
    const expectedIndex = returnedDocs.findIndex((n) => String(n).toLowerCase().includes(q.expectedDoc.toLowerCase().replace(/\.pdf$/i, '')) || String(n).toLowerCase() === q.expectedDoc.toLowerCase());
    const expectedDoc = seededDocs.find((d) => d.file === q.expectedDoc);
    const sourcesWithCitations = sources.filter((s) => s.docId && s.name && Number(s.page) > 0 && s.quote && s.openUrl === `/api/documents/${s.docId}/file`);
    const returnedPages = Array.from(new Set(sources.map((s) => s.page).filter((p) => Number(p) > 0)));
    results.push({
      id: q.id,
      kind: q.kind,
      query: q.query,
      expectedDoc: q.expectedDoc,
      expectedDocChunksInIndex: expectedDoc ? expectedDoc.chunks : null,
      expectedDocStatus: expectedDoc ? expectedDoc.extractionStatus : null,
      actualType: res.type,
      actualIntent: (res.debug && res.debug.intent) || '',
      routingSource: (res.debug && res.debug.routingSource) || (trace && trace.routingSource) || '',
      returnedDocs,
      expectedDocRank: expectedIndex >= 0 ? expectedIndex + 1 : null,
      expectedDocRetrieved: expectedIndex >= 0,
      notFound: res.type === 'not_found',
      verified: res.verified !== false,
      confidence: res.confidence,
      messagePreview: String(res.message || '').slice(0, 220),
      sourcesCount: sources.length,
      sourcesWithValidCitations: sourcesWithCitations.length,
      citationValid: sources.length > 0 ? sourcesWithCitations.length === sources.length : false,
      returnedPages,
      sourceDetails: sources.slice(0, 5).map((s) => ({ docId: s.docId, name: s.name, page: s.page, quotePreview: String(s.quote || '').slice(0, 120), hasOpenUrl: s.openUrl === `/api/documents/${s.docId}/file` })),
      latencyMs,
      traceId: res.traceId || null,
      tracePersisted: !!trace,
      trace: trace ? {
        intent: trace.intent,
        route: trace.route,
        routingSource: trace.routingSource,
        routeAttempts: trace.routeAttempts,
        fallbacks: (trace.fallbacks || []).map((f) => ({ stage: f.stage, type: f.type, reason: String(f.reason || '').slice(0, 140) })),
        stages: trace.stages,
        retrieval: trace.retrieval ? {
          relaxed: trace.retrieval.relaxed,
          variants: trace.retrieval.variants,
          passedGate: trace.retrieval.passedGate,
          maxDenseScore: trace.retrieval.maxDenseScore,
          docs: (trace.retrieval.docs || []).map((d) => ({ docName: d.docName, rerankScore: d.rerankScore })),
          chunks: (trace.retrieval.chunks || []).slice(0, 8).map((c) => ({ docName: c.docName, pageNo: c.pageNo, sourceQuality: c.sourceQuality, denseScore: c.denseScore, bm25Score: c.bm25Score, variants: c.variants })),
        } : null,
        verification: trace.verification || null,
        result: trace.result || null,
      } : null,
    });
    console.log(`#${q.id}: type=${res.type} expectedRetrieved=${expectedIndex >= 0} rank=${expectedIndex >= 0 ? expectedIndex + 1 : '-'} citations=${sourcesWithCitations.length}/${sources.length} latency=${latencyMs}ms docs=${returnedDocs.join(' | ') || '-'}`);
  }

  const counters = metrics.snapshot();
  const summary = {
    generatedAt: new Date().toISOString(),
    embeddingModel: modelInfo,
    llmModel: process.env.RAG_LLM_MODEL || 'gemini-3.5-flash-lite',
    seededDocs,
    totalChunksIndexed: allChunks.length,
    counters,
    summary: {
      queries: results.length,
      expectedDocRetrieved: results.filter((r) => r.expectedDocRetrieved).length,
      expectedDocRetrievedPct: Number(((results.filter((r) => r.expectedDocRetrieved).length / results.length) * 100).toFixed(1)),
      notFoundCount: results.filter((r) => r.notFound).length,
      notFoundDespiteIndexedExpectedDoc: results.filter((r) => r.notFound && r.expectedDocChunksInIndex > 0).map((r) => ({ id: r.id, query: r.query, expectedDoc: r.expectedDoc, expectedDocChunksInIndex: r.expectedDocChunksInIndex })),
      notFoundWithZeroChunksDoc: results.filter((r) => r.notFound && r.expectedDocChunksInIndex === 0).map((r) => ({ id: r.id, query: r.query, expectedDoc: r.expectedDoc })),
      verifiedCount: results.filter((r) => r.verified).length,
      citationValidCases: results.filter((r) => r.citationValid).length,
      avgLatencyMs: Math.round(results.reduce((s, r) => s + r.latencyMs, 0) / Math.max(1, results.length)),
      maxLatencyMs: Math.max(...results.map((r) => r.latencyMs)),
      qdrantMongoMismatchCount: counters.qdrant_mongo_mismatch_count,
      qdrantFallbackCount: counters.qdrant_fallback_count,
      geminiFallbackCount: counters.gemini_fallback_count,
      ocrLowQualityPageCountDuringQueries: counters.ocr_low_quality_page_count,
      traceCoveragePct: Number(((results.filter((r) => r.tracePersisted).length / results.length) * 100).toFixed(1)),
    },
    results,
  };

  console.log(`Summary: expectedRetrieved=${summary.summary.expectedDocRetrieved}/${results.length} notFound=${summary.summary.notFoundCount} notFoundDespiteIndexed=${summary.summary.notFoundDespiteIndexedExpectedDoc.length} verified=${summary.summary.verifiedCount}/${results.length} citationsValid=${summary.summary.citationValidCases}/${results.length} avgLatency=${summary.summary.avgLatencyMs}ms qdrantMongoMismatch=${counters.qdrant_mongo_mismatch_count} geminiFallback=${JSON.stringify(counters.gemini_fallback_count)}`);
  if (outputPath) {
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, JSON.stringify(summary, null, 2), 'utf8');
    console.log(`Wrote ${outputPath}`);
  }

  // Cleanup temporary user data
  await cleanupTempUser(evalUser._id, activeDocIds);
  activeUserId = null;
  await mongoose.connection.close().catch(() => {});
}

main().catch(async (err) => {
  console.error('[semanticQueryRealSamples]', err);
  if (activeUserId) await cleanupTempUser(activeUserId, activeDocIds);
  await mongoose.connection.close().catch(() => {});
  process.exit(1);
});
