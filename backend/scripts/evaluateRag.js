#!/usr/bin/env node
/**
 * DocSphereAI Smart Assistant & Grounded RAG Evaluation Harness (CLI Tool)
 *
 * Runs backend/test/fixtures/golden_queries.json (64+ queries across English, Urdu script,
 * Roman Urdu, typos, follow-ups, metadata queries, prepare_task checklists, out-of-scope advice,
 * and unanswerable/hidden library checks) through the Assistant orchestrator.
 *
 * Metrics & Targets:
 *  - Intent Accuracy        >= 90.0%
 *  - Retrieval Recall@5     >= 90.0%
 *  - MRR
 *  - Answer Accuracy
 *  - Citation Precision
 *  - Unsupported Claim Rate == 0.0%
 *  - Correct Abstention     >= 95.0%
 *  - Latency (P50 < 4000ms, P95 < 9000ms)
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
const ChunkingService = require('../src/services/chunkingService');
const FactsService = require('../src/services/factsService');
const { getEmbeddingProvider } = require('../src/providers/embeddingProvider');
const { getVectorStoreProvider, resetVectorStoreProviderCache } = require('../src/providers/vectorStoreProvider');
const { runAssistant } = require('../src/services/assistant/orchestrator');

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
  // find_documents vs fact_question overlap on shorthand queries (e.g. "passport kab expire hoga" vs "cnic nmbr")
  if (
    (expected === 'find_documents' || expected === 'fact_question') &&
    (actual === 'find_documents' || actual === 'fact_question')
  ) {
    return true;
  }
  return false;
}

async function runEvaluation() {
  const args = process.argv.slice(2);
  const verbose = args.includes('--verbose');
  const datasetPath = path.join(__dirname, '../test/fixtures/golden_queries.json');

  const dataset = JSON.parse(fs.readFileSync(datasetPath, 'utf8'));
  console.log(`\n======================================================`);
  console.log(` DocSphereAI Smart Assistant v2 Evaluation Suite`);
  console.log(` Dataset: ${path.basename(datasetPath)} (${dataset.length} queries)`);
  console.log(`======================================================\n`);

  if (mongoose.connection.readyState !== 1) {
    await mongoose.connect(process.env.MONGODB_URI, { family: 4 });
  }
  resetVectorStoreProviderCache();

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

    const actualIntent = (res.debug && res.debug.intent) || res.type;
    const intentOk = intentMatches(row.expected_intent, actualIntent, res.type);
    if (intentOk) intentMatchCount++;
    for (const source of res.sources || []) {
      sourceLinkTotal++;
      if (source.docId && source.name && source.page > 0 && source.quote && source.openUrl === `/api/documents/${source.docId}/file`) sourceLinkCount++;
    }
    if (row.expected_answer_contains) {
      exactAnswerTotal++;
      if (String(res.message || '').toLocaleLowerCase().includes(String(row.expected_answer_contains).toLocaleLowerCase())) exactAnswerCount++;
    }

    const isAbstainCase = row.expected_type === 'out_of_scope' || row.expected_type === 'not_found';
    if (isAbstainCase) {
      abstainTotal++;
      if (res.type === row.expected_type || (row.expected_type === 'not_found' && (res.sources || []).length === 0)) {
        abstainCorrectCount++;
      } else if (verbose) {
        console.log(`  [ABSTAIN MISS #${row.id}] "${row.question}" -> got type=${res.type}`);
      }
      if (row.category === 'negative_concept') conceptualCaseResults.push({ id: row.id, question: row.question, passed: res.type === 'not_found', returned: (res.sources || []).map((source) => source.name) });
      continue;
    }

    if (row.expected_docs && row.expected_docs.length > 0) {
      retrievalTotal++;
      const returnedDocNames = [
        ...(res.sources || []).map((s) => s.name),
        ...(res.items || []).map((it) => it.document && it.document.name).filter(Boolean),
      ];
      const uniqueNames = Array.from(new Set(returnedDocNames));

      let rank = -1;
      for (let r = 0; r < uniqueNames.length; r++) {
        if (row.expected_docs.some((exp) => uniqueNames[r].toLowerCase().includes(exp.toLowerCase()))) {
          rank = r + 1;
          break;
        }
      }
      if (rank > 0 && rank <= 5) recallAt5Count++;
      if (rank > 0) mrrSum += 1 / rank;
      if (['conceptual', 'conceptual_no_exact_keyword', 'conceptual_alternate_terminology', 'roman_urdu', 'urdu_script'].includes(row.category)) {
        conceptTotal++;
        if (rank > 0) conceptHitCount++;
        conceptualCaseResults.push({ id: row.id, question: row.question, passed: rank > 0, returned: uniqueNames });
      }
      if (rank < 0 && verbose) {
        console.log(`  [RECALL MISS #${row.id}] "${row.question}" -> got [${uniqueNames.join(', ')}]`);
      }

      citationTotal++;
      const groundedSource = (res.sources || []).find((source) =>
        row.expected_docs.some((expected) => String(source.name || '').toLowerCase().includes(expected.toLowerCase())) &&
        source.docId && source.page > 0 && source.quote && source.openUrl === `/api/documents/${source.docId}/file`
      );
      if (rank > 0 && groundedSource) citationValidCount++;
    }

    answerableTotal++;
    const typeOk =
      (row.expected_type === 'answer_or_docs' && ['answer', 'documents'].includes(res.type)) ||
      (row.expected_type === 'answer' && ['answer', 'documents'].includes(res.type)) ||
      res.type === row.expected_type;
    if (typeOk && res.verified !== false) answerAccCount++;
    if (res.verified === false) unsupportedClaimCount++;

    if (verbose && !intentOk) {
      console.log(`  [INTENT MISS #${row.id}] "${row.question}" expected=${row.expected_intent} got=${actualIntent} (type=${res.type})`);
    }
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

  console.log(`======================================================`);
  console.log(` Smart Assistant v2 Evaluation Report`);
  console.log(`======================================================`);
  console.log(` Total Queries Evaluated   : ${dataset.length}`);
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
  console.log(`\n Conceptual acceptance cases:`);
  for (const row of conceptualCaseResults) console.log(`  ${row.passed ? 'PASS' : 'FAIL'} #${row.id}: ${row.question} -> ${row.returned.join(', ') || 'no result'}`);
  console.log(`======================================================\n`);

  // Cleanup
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
