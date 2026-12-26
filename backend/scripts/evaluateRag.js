#!/usr/bin/env node
/**
 * DocSphereAI Smart Assistant & Grounded RAG Evaluation Harness (CLI Tool)
 *
 * Runs backend/test/fixtures/golden_queries.json (71 queries across English, Urdu script,
 * Roman Urdu, typos, follow-ups, metadata queries, prepare_task checklists, out-of-scope advice,
 * and unanswerable/hidden library checks) through the Assistant orchestrator.
 *
 * Outputs structured JSON (--output path) including per-query traces, failure stage,
 * aggregate metrics, and in-memory counters snapshot.
 */
const dns = require('dns');
dns.setDefaultResultOrder('ipv4first');
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
require('dotenv').config({ path: path.join(__dirname, '../.env') });

process.env.ASSISTANT_DEBUG = '1';

const User = require('../src/models/User');
const Document = require('../src/models/Document');
const Chunk = require('../src/models/Chunk');
const DocumentFact = require('../src/models/DocumentFact');
const AssistantTurn = require('../src/models/AssistantTurn');
const PipelineTrace = require('../src/models/PipelineTrace');
const ChunkingService = require('../src/services/chunkingService');
const FactsService = require('../src/services/factsService');
const metrics = require('../src/services/metricsService');
const { getEmbeddingProvider } = require('../src/providers/embeddingProvider');
const { getVectorStoreProvider, resetVectorStoreProviderCache } = require('../src/providers/vectorStoreProvider');
const { runAssistant } = require('../src/services/assistant/orchestrator');

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const key = argv[i].slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) out[key] = true;
      else { out[key] = next; i++; }
    } else out._.push(argv[i]);
  }
  return out;
}

async function seedLibrary(userId) {
  const embedder = getEmbeddingProvider();
  const vs = getVectorStoreProvider();

  const in15Days = new Date(Date.now() + 15 * 24 * 60 * 60 * 1000);
  const specs = [
    {
      name: 'Official Passport',
      originalName: 'passport.pdf',
      category: 'Identity',
      type: 'Passport',
      author: 'Ministry of Interior',
      expiry: new Date('2029-04-18T00:00:00.000Z'),
      text: 'Government of Pakistan International Passport issued by Ministry of Interior. Passport Number A982341. Valid until April 18, 2029. Holder: Muhammad Ali.',
      summary: 'International Passport A982341 valid until April 18, 2029.',
    },
    {
      name: 'Pakistan National Identity Card',
      originalName: 'cnic.pdf',
      category: 'Identity',
      type: 'CNIC',
      author: 'NADRA Pakistan',
      expiry: new Date('2028-09-30T00:00:00.000Z'),
      text: 'PAKISTAN National Identity Card issued by NADRA Pakistan. Name: Muhammad Ali. Father Name: Tariq Mahmood. Identity Number 35202-1234567-1. Date of Birth 12.05.1999. Date of Expiry 30.09.2028.',
      summary: 'CNIC 35202-1234567-1 issued by NADRA Pakistan.',
    },
    {
      name: 'BSCS University Degree',
      originalName: 'degree.pdf',
      category: 'Academic',
      type: 'Degree Certificate',
      author: 'Riphah International University',
      text: 'Bachelor of Science in Computer Science (BSCS) Degree Certificate awarded by Riphah International University to Muhammad Ali on June 15, 2024.',
      summary: 'BSCS Degree Certificate from Riphah International University.',
    },
    {
      name: 'Degree Academic Transcript',
      originalName: 'transcript.pdf',
      category: 'Academic',
      type: 'University Transcript',
      author: 'Riphah International University',
      text: 'Official Academic Transcript from Riphah International University. Program: BSCS Data Science & Computer Vision. Total GPA 3.89 on scale of 4.0.',
      summary: 'University Transcript with Total GPA 3.89.',
    },
    {
      name: 'Muhammad Ali CV',
      originalName: 'cv.pdf',
      category: 'Career',
      type: 'CV / Resume',
      author: 'Muhammad Ali',
      text: 'Curriculum Vitae (CV) of Muhammad Ali. Skills: Flutter, Node.js, Python, Machine Learning, Qdrant Vector DB. Experience: Software Engineer Intern at TechCorp 2024.',
      summary: 'CV listing Flutter, Node.js, Python, and ML skills.',
    },
    {
      name: 'Monthly Bank Statement',
      originalName: 'bank_statement.pdf',
      category: 'Finance',
      type: 'Bank Statement',
      author: 'HBL Bank',
      text: 'HBL Bank Monthly Bank Statement for Account PK99HABB00112233. Closing Balance: 450000 PKR as of October 31, 2026.',
      summary: 'HBL Bank Statement showing 450000 PKR closing balance.',
    },
    {
      name: 'Computer Vision Research Paper',
      originalName: 'research_paper.pdf',
      category: 'Research',
      type: 'Research Paper',
      author: 'IEEE / Muhammad Ali',
      text: 'Research Paper Title: Hybrid Quantization for Edge Neural Networks. Authors: Muhammad Ali. Evaluates 8-bit quantization achieving 94.2% top-1 accuracy on CIFAR-100.',
      summary: 'IEEE Research Paper on Hybrid Quantization (94.2% accuracy).',
    },
    {
      name: 'FYP Defense Slide Deck',
      originalName: 'slide_deck.pptx',
      category: 'Presentations',
      type: 'Presentation',
      author: 'DocSphereAI Team',
      text: 'Final Year Project (FYP) Defense Presentation Slide Deck for DocSphereAI. 18 slides covering Grounded RAG, Qdrant Vector Search, Hybrid BM25, and Gemini Vision OCR.',
      summary: '18-slide FYP defense presentation for DocSphereAI.',
    },
    {
      name: 'Driving Licence',
      originalName: 'licence.pdf',
      category: 'Licence',
      type: 'Driving Licence',
      author: 'Islamabad Traffic Police',
      expiry: in15Days,
      text: 'Islamabad Traffic Police Driving Licence Number ITP-88421. Valid for LTV cars. Expiring within 15 days.',
      summary: 'Driving Licence expiring soon.',
    },
    {
      name: 'Regular Languages Notes',
      originalName: 'regular_languages_notes.pdf',
      category: 'Academic',
      type: 'Course Notes',
      status: 'Ready',
      text: 'Symbolic patterns describe sets of strings using concatenation, alternation, and Kleene closure. Finite-state recognizers accept strings described by these patterns. The notes compare equivalent pattern expressions and state machines.',
      summary: 'Notes on symbolic string patterns, operations, and finite-state recognition.',
      topics: ['formal languages', 'symbolic patterns', 'finite-state recognition'],
      concepts: ['concatenation', 'alternation', 'Kleene closure', 'finite-state recognizers'],
      subjectArea: 'Formal language methods',
    },
    {
      name: 'State Transition Notes',
      originalName: 'state_transition_notes.pdf',
      category: 'Academic',
      type: 'Course Notes',
      status: 'Ready',
      text: 'An input symbol moves a system between named states. Acceptance depends on reaching designated final states. Transition tables describe which input sequences are accepted.',
      summary: 'State transitions and acceptance conditions for sequences.',
      topics: ['state transitions', 'sequence acceptance'],
      concepts: ['transition tables', 'acceptance states', 'input sequences'],
      subjectArea: 'Finite-state systems',
    },
    {
      name: 'Hidden Private Note',
      originalName: 'hidden_note.pdf',
      category: 'Other',
      type: 'Private Note',
      author: 'Self',
      hidden: true,
      text: 'Hidden private note secret code 778899 and personal diary.',
      summary: 'Hidden private note.',
    },
  ];

  const allChunks = [];
  for (const s of specs) {
    const doc = await Document.create({
      userId,
      filePath: `uploads/eval-${s.originalName}`,
      mimeType: 'application/pdf',
      size: 2048,
      status: 'Ready',
      ...s,
    });
    const chunks = ChunkingService.createChunks(doc);
    for (const ch of chunks) {
      ch.subjectArea = doc.subjectArea || '';
      ch.topics = doc.topics || [];
      ch.embedding = await embedder.embedDocument(ChunkingService.buildEmbeddingText(ch, doc));
      ch.embeddingModel = embedder.getModelInfo().model;
      ch.embeddingDim = embedder.getModelInfo().dimension;
      allChunks.push(ch);
    }
    await FactsService.syncDocumentFacts(doc, chunks, 'ocr');
  }

  await vs.upsertChunks(allChunks);
  return specs.length;
}

function intentMatches(expected, actual, type) {
  if (expected === 'out_of_scope') return type === 'out_of_scope';
  if (expected === 'not_found') return type === 'not_found';
  if (expected === actual) return true;
  if (
    (expected === 'find_documents' || expected === 'fact_question') &&
    (actual === 'find_documents' || actual === 'fact_question')
  ) {
    return true;
  }
  return false;
}

function summarizeTrace(trace) {
  if (!trace) return null;
  return {
    traceId: trace.traceId,
    question: trace.question,
    intent: trace.intent,
    route: trace.route,
    routingSource: trace.routingSource,
    routeAttempts: trace.routeAttempts || [],
    fallbacks: trace.fallbacks || [],
    stages: trace.stages || [],
    events: (trace.events || []).slice(0, 100),
    verification: trace.verification || null,
    retrieval: trace.retrieval
      ? {
        relaxed: trace.retrieval.relaxed,
        variants: trace.retrieval.variants,
        maxDenseScore: trace.retrieval.maxDenseScore,
        confidence: trace.retrieval.confidence,
        passedGate: trace.retrieval.passedGate,
        docs: trace.retrieval.docs || [],
        chunks: trace.retrieval.chunks || [],
        variantDebug: (trace.retrieval.variantDebug || []).map((v) => ({
          variant: v.variant,
          status: v.status,
          returned: v.returned,
          maxDenseScore: v.maxDenseScore,
        })),
      }
      : null,
    result: trace.result || null,
    latencyMs: trace.latencyMs,
    createdAt: trace.createdAt,
  };
}

function deriveFirstDivergence({ row, res, trace, rank, reasons }) {
  if (reasons.length === 0) return null;
  const stages = (trace && trace.stages) || [];
  const guardStage = stages.find((s) => s.stage === 'stage0_guard');
  if (guardStage && guardStage.ok === false && row.expected_intent !== 'out_of_scope' && row.expected_type !== 'out_of_scope') {
    return { stage: 'stage0_guard', detail: `guard blocked query (type=${guardStage.type})` };
  }
  if (reasons.includes('intent_mismatch')) {
    return { stage: 'stage1_intent_routing', detail: `expected=${row.expected_intent} actual=${(res.debug && res.debug.intent) || res.type}` };
  }
  if (reasons.includes('expected_docs_not_retrieved')) {
    return { stage: 'stage3_retrieval', detail: `expected docs ${JSON.stringify(row.expected_docs)} not in returned results` };
  }
  const verification = trace && trace.verification;
  if (verification && verification.verified === false && reasons.includes('unverified')) {
    const verStage = stages.filter((s) => s.stage === 'stage4_verification').pop();
    return { stage: 'stage4_verification', detail: `verifier rejected: ${(verStage && verStage.reasons || []).join(',') || 'unknown'}` };
  }
  if (row.expected_type === 'not_found' || row.expected_type === 'out_of_scope') {
    return { stage: 'stage5_compose', detail: `expected abstain type=${row.expected_type}, got type=${res.type}` };
  }
  if (res.type === 'not_found') {
    const retrievalStage = stages.filter((s) => s.stage === 'stage3_retrieval').pop();
    return {
      stage: rank > 0 ? 'stage5_compose' : 'stage3_retrieval',
      detail: `expected answer, got not_found (passedGate=${retrievalStage ? retrievalStage.passedGate : 'n/a'})`,
    };
  }
  if (reasons.includes('expected_answer_text_missing')) {
    return { stage: 'stage5_compose', detail: `answer text missing expected substring "${row.expected_answer_contains}"` };
  }
  if (reasons.includes('answer_type_mismatch')) {
    return { stage: 'stage5_compose', detail: `expected_type=${row.expected_type} actual_type=${res.type}` };
  }
  if (reasons.includes('source_citation_incomplete')) {
    return { stage: 'stage5_source_citation', detail: 'source missing docId/page/quote/openUrl' };
  }
  if (reasons.includes('unverified')) {
    return { stage: 'stage4_verification', detail: 'response marked unverified' };
  }
  return { stage: 'unknown', detail: reasons.join(',') };
}

async function runEvaluation() {
  const args = parseArgs(process.argv.slice(2));
  const verbose = !!args.verbose;
  const datasetPath = args.dataset ? path.resolve(process.cwd(), args.dataset) : path.join(__dirname, '../test/fixtures/golden_queries.json');
  const outputPath = args.output ? path.resolve(process.cwd(), args.output) : null;

  const dataset = JSON.parse(fs.readFileSync(datasetPath, 'utf8'));
  console.log(`\n======================================================`);
  console.log(` DocSphereAI Smart Assistant v2 Evaluation Suite`);
  console.log(` Dataset: ${path.basename(datasetPath)} (${dataset.length} queries)`);
  console.log(` Tracing: enabled (persisted PipelineTrace per query)`);
  console.log(`======================================================\n`);

  if (mongoose.connection.readyState !== 1) {
    await mongoose.connect(process.env.MONGODB_URI, { family: 4 });
  }
  resetVectorStoreProviderCache();
  metrics.reset();

  const evalUser = await User.create({
    fullName: 'Assistant Eval User',
    email: `eval_v2_${Date.now()}@example.com`,
    password: 'Password123!',
    role: 'Owner',
  });

  const seededCount = await seedLibrary(evalUser._id);
  console.log(`Seeded ${seededCount} reference documents. Running evaluation...\n`);

  let intentMatchCount = 0;
  let recallAt5Count = 0;
  let mrrSum = 0;
  let retrievalTotal = 0;
  let conceptTotal = 0;
  let conceptHitCount = 0;

  let answerAccCount = 0;
  let answerableTotal = 0;

  let citationValidCount = 0;
  let citationTotal = 0;

  let unsupportedClaimCount = 0;

  let abstainCorrectCount = 0;
  let abstainTotal = 0;
  let exactAnswerTotal = 0;
  let exactAnswerCount = 0;
  let sourceLinkTotal = 0;
  let sourceLinkCount = 0;
  const conceptualCaseResults = [];
  const perQueryResults = [];
  const failures = [];
  const failureStageCounts = {};

  const latencies = [];
  const convMap = new Map();

  for (let i = 0; i < dataset.length; i++) {
    const row = dataset[i];
    const convId = row.convGroup
      ? convMap.get(row.convGroup) || `eval-${row.convGroup}-${Date.now()}`
      : `eval-q-${row.id}-${Date.now()}`;
    if (row.convGroup) convMap.set(row.convGroup, convId);

    const t0 = Date.now();
    const res = await runAssistant({ text: row.question, userId: evalUser._id, conversationId: convId });
    const ms = Date.now() - t0;
    latencies.push(ms);

    // Fetch persisted trace to prove PipelineTrace persistence works for every query.
    const persisted = res.traceId
      ? await PipelineTrace.findOne({ traceId: res.traceId, userId: evalUser._id }).lean()
      : null;
    const trace = persisted || null;

    const answers = res.sources || [];
    const itemDocs = (res.items || []).map((it) => it.document && it.document.name).filter(Boolean);
    const returnedDocNames = Array.from(new Set([...answers.map((s) => s.name), ...itemDocs]));

    let rank = -1;
    if (row.expected_docs && row.expected_docs.length > 0) {
      for (let r = 0; r < returnedDocNames.length; r++) {
        if (row.expected_docs.some((exp) => returnedDocNames[r].toLowerCase().includes(exp.toLowerCase()))) {
          rank = r + 1;
          break;
        }
      }
      metrics.recordRetrievalRecall(5, rank > 0 && rank <= 5);
      metrics.recordRetrievalRecall(10, rank > 0 && rank <= 10);
      metrics.recordRetrievalRecall(20, rank > 0 && rank <= 20);
    }

    const actualIntent = (res.debug && res.debug.intent) || res.type;
    const intentOk = intentMatches(row.expected_intent, actualIntent, res.type);
    if (intentOk) intentMatchCount++;
    for (const source of res.sources || []) {
      sourceLinkTotal++;
      if (source.docId && source.name && source.page > 0 && source.quote && source.openUrl === `/api/documents/${source.docId}/file`) sourceLinkCount++;
    }

    let answerContainsOk = null;
    if (row.expected_answer_contains) {
      exactAnswerTotal++;
      answerContainsOk = String(res.message || '').toLocaleLowerCase().includes(String(row.expected_answer_contains).toLocaleLowerCase());
      if (answerContainsOk) exactAnswerCount++;
    }

    const reasons = [];
    if (!intentOk) reasons.push('intent_mismatch');

    const isAbstainCase = row.expected_type === 'out_of_scope' || row.expected_type === 'not_found';
    let casePassed = true;
    let typeOk = true;

    if (isAbstainCase) {
      abstainTotal++;
      typeOk = res.type === row.expected_type || (row.expected_type === 'not_found' && (res.sources || []).length === 0);
      if (typeOk) abstainCorrectCount++;
      else {
        reasons.push(`expected_abstain_${row.expected_type}`);
        if (verbose) console.log(`  [ABSTAIN MISS #${row.id}] "${row.question}" -> got type=${res.type}`);
      }
      if (row.category === 'negative_concept') conceptualCaseResults.push({ id: row.id, question: row.question, passed: res.type === 'not_found', returned: (res.sources || []).map((source) => source.name) });
    } else {
      if (row.expected_docs && row.expected_docs.length > 0) {
        retrievalTotal++;
        if (rank > 0 && rank <= 5) recallAt5Count++;
        if (rank > 0) mrrSum += 1 / rank;
        if (['conceptual', 'conceptual_no_exact_keyword', 'conceptual_alternate_terminology', 'roman_ur', 'urdu_script'].includes(row.category)) {
          conceptTotal++;
          if (rank > 0) conceptHitCount++;
          conceptualCaseResults.push({ id: row.id, question: row.question, passed: rank > 0, returned: returnedDocNames });
        }
        if (rank < 0) {
          reasons.push('expected_docs_not_retrieved');
          if (verbose) console.log(`  [RECALL MISS #${row.id}] "${row.question}" -> got [${returnedDocNames.join(', ')}]`);
        }

        citationTotal++;
        const groundedSource = (res.sources || []).find((source) =>
          row.expected_docs.some((expected) => String(source.name || '').toLowerCase().includes(expected.toLowerCase())) &&
          source.docId && source.page > 0 && source.quote && source.openUrl === `/api/documents/${source.docId}/file`
        );
        if (rank > 0 && groundedSource) citationValidCount++;
        else if (rank > 0) reasons.push('source_citation_incomplete');
      }

      answerableTotal++;
      typeOk =
        (row.expected_type === 'answer_or_docs' && ['answer', 'documents'].includes(res.type)) ||
        (row.expected_type === 'answer' && ['answer', 'documents'].includes(res.type)) ||
        res.type === row.expected_type;
      if (typeOk && res.verified !== false) answerAccCount++;
      if (res.verified === false) {
        unsupportedClaimCount++;
        reasons.push('unverified');
      }
      if (row.expected_answer_contains && answerContainsOk === false) {
        reasons.push('expected_answer_text_missing');
        if (verbose) console.log(`  [ANSWER MISS #${row.id}] "${row.question}" -> missing "${row.expected_answer_contains}"`);
      }
      if (!typeOk) {
        reasons.push('answer_type_mismatch');
        if (verbose) console.log(`  [TYPE MISS #${row.id}] "${row.question}" expected=${row.expected_type} got=${res.type}`);
      }
    }

    if (verbose && !intentOk) {
      console.log(`  [INTENT MISS #${row.id}] "${row.question}" expected=${row.expected_intent} got=${actualIntent} (type=${res.type})`);
    }

    casePassed = reasons.length === 0;
    const divergence = deriveFirstDivergence({ row, res, trace, rank, reasons });
    if (divergence) {
      failureStageCounts[divergence.stage] = (failureStageCounts[divergence.stage] || 0) + 1;
    }

    const record = {
      id: row.id,
      question: row.question,
      category: row.category,
      expected_intent: row.expected_intent,
      actual_intent: actualIntent,
      intent_ok: intentOk,
      expected_type: row.expected_type,
      actual_type: res.type,
      expected_docs: row.expected_docs || [],
      returned_docs: returnedDocNames,
      rank,
      recall_at_5: row.expected_docs && row.expected_docs.length > 0 ? rank > 0 && rank <= 5 : null,
      answer_contains_ok: answerContainsOk,
      verified: res.verified,
      confidence: res.confidence,
      sources_count: (res.sources || []).length,
      items_count: (res.items || []).length,
      passed: casePassed,
      failure_reasons: reasons,
      first_divergence: divergence,
      trace_id: res.traceId || null,
      trace_persisted: !!persisted,
      latency_ms: ms,
      trace: summarizeTrace(persisted),
    };
    perQueryResults.push(record);
    if (!casePassed) failures.push(record);
  }

  latencies.sort((a, b) => a - b);
  const p50 = latencies[Math.floor(latencies.length * 0.5)] || 0;
  const p95 = latencies[Math.floor(latencies.length * 0.95)] || latencies[latencies.length - 1] || 0;

  const intentAcc = (intentMatchCount / dataset.length) * 100;
  const recall5 = retrievalTotal > 0 ? (recallAt5Count / retrievalTotal) * 100 : 100;
  const mrr = retrievalTotal > 0 ? mrrSum / retrievalTotal : 1.0;
  const answerAcc = answerableTotal > 0 ? (answerAccCount / answerableTotal) * 100 : 100;
  const citationPrec = citationTotal > 0 ? (citationValidCount / citationTotal) * 100 : 100;
  const conceptRecall = conceptTotal > 0 ? (conceptHitCount / conceptTotal) * 100 : 100;
  const exactAnswerAcc = exactAnswerTotal > 0 ? (exactAnswerCount / exactAnswerTotal) * 100 : null;
  const sourceLinkRate = sourceLinkTotal > 0 ? (sourceLinkCount / sourceLinkTotal) * 100 : 100;
  const unsupportedRate = (unsupportedClaimCount / dataset.length) * 100;
  const abstainRate = abstainTotal > 0 ? (abstainCorrectCount / abstainTotal) * 100 : 100;
  const passedCount = perQueryResults.filter((r) => r.passed).length;
  const failedCount = dataset.length - passedCount;
  const traceCoverage = perQueryResults.filter((r) => r.trace_persisted).length / dataset.length;
  const categoryFailureSummary = {};
  for (const rec of perQueryResults) {
    const cat = rec.category || 'unknown';
    if (!categoryFailureSummary[cat]) categoryFailureSummary[cat] = { total: 0, passed: 0, failed: 0 };
    categoryFailureSummary[cat].total++;
    if (rec.passed) categoryFailureSummary[cat].passed++;
    else categoryFailureSummary[cat].failed++;
  }

  const metricsSnapshot = metrics.snapshot();

  const summary = {
    generatedAt: new Date().toISOString(),
    dataset: path.basename(datasetPath),
    datasetSize: dataset.length,
    vectorStore: process.env.RAG_VECTOR_STORE || 'atlas',
    embeddingModel: (() => { try { return getEmbeddingProvider().getModelInfo(); } catch (_) { return null; } })(),
    totals: {
      passed: passedCount,
      failed: failedCount,
      passRatePct: Number(((passedCount / dataset.length) * 100).toFixed(2)),
      failRatePct: Number(((failedCount / dataset.length) * 100).toFixed(2)),
      traceCoveragePct: Number((traceCoverage * 100).toFixed(2)),
    },
    metrics: {
      intentAccuracyPct: Number(intentAcc.toFixed(2)),
      retrievalRecallAt5Pct: Number(recall5.toFixed(2)),
      conceptRecallPct: Number(conceptRecall.toFixed(2)),
      mrr: Number(mrr.toFixed(4)),
      answerAccuracyPct: Number(answerAcc.toFixed(2)),
      citationPrecisionPct: Number(citationPrec.toFixed(2)),
      exactAnswerAccuracyPct: exactAnswerAcc === null ? null : Number(exactAnswerAcc.toFixed(2)),
      sourceLinkRatePct: Number(sourceLinkRate.toFixed(2)),
      unsupportedClaimRatePct: Number(unsupportedRate.toFixed(2)),
      correctAbstentionRatePct: Number(abstainRate.toFixed(2)),
      latencyP50Ms: p50,
      latencyP95Ms: p95,
    },
    counters: metricsSnapshot,
    failureStageCounts,
    categoryFailureSummary,
    conceptualCaseResults,
    failures: failures.map((f) => ({
      id: f.id,
      question: f.question,
      category: f.category,
      expected_intent: f.expected_intent,
      actual_intent: f.actual_intent,
      expected_type: f.expected_type,
      actual_type: f.actual_type,
      expected_docs: f.expected_docs,
      returned_docs: f.returned_docs,
      failure_reasons: f.failure_reasons,
      first_divergence: f.first_divergence,
      trace_id: f.trace_id,
    })),
    perQueryResults,
  };

  console.log(`======================================================`);
  console.log(` Smart Assistant v2 Evaluation Report`);
  console.log(`======================================================`);
  console.log(` Total Queries Evaluated   : ${dataset.length}`);
  console.log(` Passed / Failed           : ${passedCount} / ${failedCount} (pass ${(passedCount / dataset.length * 100).toFixed(1)}%)`);
  console.log(` Trace Persistence Coverage: ${(traceCoverage * 100).toFixed(1)}%`);
  console.log(` Intent Accuracy           : ${intentAcc.toFixed(1)}% (Target >= 90%)`);
  console.log(` Retrieval Recall@5        : ${recall5.toFixed(1)}% (Target >= 90%)`);
  console.log(` Concept Retrieval Recall  : ${conceptRecall.toFixed(1)}% (${conceptHitCount}/${conceptTotal})`);
  console.log(` Mean Reciprocal Rank (MRR): ${mrr.toFixed(3)}`);
  console.log(` Answer Accuracy           : ${answerAcc.toFixed(1)}%`);
  console.log(` Citation Precision        : ${citationPrec.toFixed(1)}%`);
  console.log(` Exact Answer Accuracy     : ${exactAnswerAcc === null ? 'N/A (no expected-answer strings)' : `${exactAnswerAcc.toFixed(1)}% (${exactAnswerCount}/${exactAnswerTotal})`}`);
  console.log(` Complete Source Links     : ${sourceLinkRate.toFixed(1)}% (${sourceLinkCount}/${sourceLinkTotal})`);
  console.log(` Unsupported Claim Rate    : ${unsupportedRate.toFixed(1)}% (Target == 0.0%)`);
  console.log(` Correct Abstention Rate   : ${abstainRate.toFixed(1)}% (Target >= 95%)`);
  console.log(` Latency (P50 / P95)       : ${p50} ms / ${p95} ms`);
  console.log(` Failure Stages            : ${JSON.stringify(failureStageCounts)}`);
  console.log(` Counters                  : ${JSON.stringify({ gemini_fallback_count: metricsSnapshot.gemini_fallback_count, qdrant_fallback_count: metricsSnapshot.qdrant_fallback_count, heuristic_route_count: metricsSnapshot.heuristic_route_count, verifier_reject_total: metricsSnapshot.verifier_reject_total, not_found_rate: metricsSnapshot.not_found_rate, retrieval_recall_at_k: { 5: metricsSnapshot.retrieval_recall_at_k[5], 10: metricsSnapshot.retrieval_recall_at_k[10], 20: metricsSnapshot.retrieval_recall_at_k[20] } })}`);
  if (verbose || failures.length > 0) {
    console.log(`\n Failed queries (${failures.length}):`);
    for (const f of failures) {
      console.log(`  FAIL #${f.id} [${f.category}] "${f.question}" | reasons=${f.failure_reasons.join(',')} | first=${f.first_divergence ? `${f.first_divergence.stage}: ${f.first_divergence.detail}` : 'n/a'}`);
    }
  }
  console.log(`\n Conceptual acceptance cases:`);
  for (const row of conceptualCaseResults) console.log(`  ${row.passed ? 'PASS' : 'FAIL'} #${row.id}: ${row.question} -> ${row.returned.join(', ') || 'no result'}`);
  console.log(`======================================================\n`);

  if (outputPath) {
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, JSON.stringify(summary, null, 2), 'utf8');
    console.log(`Wrote structured evaluation output to ${outputPath}`);
  }

  // Cleanup
  await PipelineTrace.deleteMany({ userId: evalUser._id }).catch(() => {});
  await AssistantTurn.deleteMany({ userId: evalUser._id });
  await DocumentFact.deleteMany({ userId: evalUser._id });
  await Chunk.deleteMany({ userId: evalUser._id });
  await Document.deleteMany({ userId: evalUser._id });
  await User.deleteOne({ _id: evalUser._id });
  await mongoose.connection.close();
}

runEvaluation().catch(async (err) => {
  console.error('[Evaluation Error]', err);
  await mongoose.connection.close().catch(() => {});
  process.exit(1);
});
