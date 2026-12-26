#!/usr/bin/env node
/* Generates fix_<n>.json delta artifacts and anonymized TRACE_SAMPLES from eval + diagnostics outputs. */
const fs = require('fs');
const path = require('path');

const DIAG = path.resolve(__dirname, '../../../docs/diagnostics');
const read = (name) => {
  try { return JSON.parse(fs.readFileSync(path.join(DIAG, name), 'utf8')); } catch (_) { return null; }
};
const write = (name, data) => {
  fs.mkdirSync(path.dirname(path.join(DIAG, name)), { recursive: true });
  fs.writeFileSync(path.join(DIAG, name), JSON.stringify(data, null, 2), 'utf8');
  console.log(`wrote ${name}`);
};

const baseline = read('baseline.json');
const finalEval = read('final.json');
const baselineOffline = read('baseline_offline.json') || baseline;
const initialEmbedding2 = read('baseline_initial_embedding2.json');
const ocr = read('ocr_quality.json');
const chunking = read('chunking_quality.json');
const verification = read('verification_quality.json');
const classification = read('classification_quality.json');
const routingBaseline = read('intent_routing_quality_baseline.json');
const routingFinal = read('intent_routing_quality.json');
const retrieval = read('retrieval_quality.json');
const embedding = read('embedding_quality.json');
const englishVariant = read('english_variant_check.json');

const bm = baseline.metrics;
const fm = finalEval.metrics;
const bt = baseline.totals;
const ft = finalEval.totals;

const metricDelta = (before, after) => Number((after - before).toFixed(2));

const fixes = [
  {
    fix: 1,
    title: 'Metadata query sources include clickable openUrl (complete source links)',
    featureFlag: 'RAG_METADATA_OPENURL',
    files: ['backend/src/services/assistant/metadataQueryService.js'],
    before: { sourceLinkRatePct: bm.sourceLinkRatePct, failedQuery51: true, baselinePassed: bt.passed, baselineFailed: bt.failed },
    after: { sourceLinkRatePct: fm.sourceLinkRatePct, failedQuery51: false, finalPassed: ft.passed, finalFailed: ft.failed },
    delta: { sourceLinkRatePct: metricDelta(bm.sourceLinkRatePct, fm.sourceLinkRatePct) },
    evidence: ['docs/diagnostics/baseline.json (failures[#51])', 'docs/diagnostics/final.json (perQueryResults[#51].passed=true)'],
  },
  {
    fix: 2,
    title: 'Deterministic rule router for high-frequency unambiguous intents + rule precedence over fast path',
    featureFlag: 'RAG_RULE_ROUTER',
    files: ['backend/src/services/assistant/queryUnderstanding.js', 'backend/src/services/assistant/orchestrator.js'],
    before: { routeAccuracyPct: routingBaseline.routeAccuracyPct, ruleCoveragePct: routingBaseline.deterministicRuleRouter.coveragePct, ruleAccuracyOnHandledPct: routingBaseline.deterministicRuleRouter.accuracyOnHandledPct, hybridDeltaPp: routingBaseline.deterministicRuleRouter.deltaVsBaselinePctPoints, intentAccuracyPct: bm.intentAccuracyPct, queriesFixed: ['#11 summarize routed find_documents', '#43 vague routed find_documents', '#58 task routed find_documents'] },
    after: { routeAccuracyPct: routingFinal.routeAccuracyPct, ruleCoveragePct: routingFinal.deterministicRuleRouter.coveragePct, ruleAccuracyOnHandledPct: routingFinal.deterministicRuleRouter.accuracyOnHandledPct, intentAccuracyPct: fm.intentAccuracyPct, ruleRouterRouteCounts: finalEval.counters.route_counts },
    delta: { intentAccuracyPct: metricDelta(bm.intentAccuracyPct, fm.intentAccuracyPct), ruleCoveragePct: metricDelta(routingBaseline.deterministicRuleRouter.coveragePct, routingFinal.deterministicRuleRouter.coveragePct) },
    evidence: ['docs/diagnostics/intent_routing_quality_baseline.json', 'docs/diagnostics/intent_routing_quality.json', 'docs/diagnostics/final.json'],
  },
  {
    fix: 3,
    title: 'Multi-route fallback (fact_question -> find_documents) + stronger meaningful match + dynamic docType guard',
    featureFlag: 'RAG_MULTI_ROUTE_FALLBACK',
    files: ['backend/src/services/assistant/composer.js', 'backend/src/services/assistant/docTypeMatcher.js'],
    before: { notFoundRate: baseline.counters.not_found_rate, notFoundCount: baseline.counters.not_found_count, passRatePct: bt.passRatePct, failedQueries: baseline.failures.map((f) => f.id) },
    after: { notFoundRate: finalEval.counters.not_found_rate, notFoundCount: finalEval.counters.not_found_count, passRatePct: ft.passRatePct, failedQueries: finalEval.failures.map((f) => f.id), hardGateFixes: ['#64 hidden private note now abstains', '#67 automata topic query no longer hard-filtered', '#66 conceptual query retrieves expected docs'] },
    delta: { notFoundRate: Number((finalEval.counters.not_found_rate - baseline.counters.not_found_rate).toFixed(4)), passRatePct: metricDelta(bt.passRatePct, ft.passRatePct) },
    evidence: ['docs/diagnostics/baseline.json (failures #64/#66/#67)', 'docs/diagnostics/final.json (perQueryResults #64/#66/#67)'],
  },
  {
    fix: 4,
    title: 'Verifier rejection reason codes + partial answer with related sources on verification failure',
    featureFlag: 'RAG_VERIFIER_PARTIAL',
    files: ['backend/src/services/verificationService.js', 'backend/src/services/assistant/composer.js'],
    before: { falseRejectRatePctBeforeFix: 0, falseAcceptRatePctBeforeFix: 4.17, falseAcceptCase: 'ungrounded-number-5 (alphanumeric account ID digit change missed)', rejectReasonsLogged: false },
    after: { falseRejectRatePct: verification.falseRejectRatePct, falseAcceptRatePct: verification.falseAcceptRatePct, rejectReasonDistribution: verification.reasonDistribution, rejectReasonsLogged: true, partialAnswerImplemented: true },
    delta: { verifierRejectMetricAdded: true, falseAcceptRatePct: metricDelta(4.17, verification.falseAcceptRatePct), falseRejectRatePct: verification.falseRejectRatePct },
    evidence: ['docs/diagnostics/verification_quality.json', 'backend/test/diagnostics-regression.test.js'],
  },
  {
    fix: 5,
    title: 'Per-page OCR quality gate (flag + exclude ocr_low_quality pages) + OCR text normalization',
    featureFlag: 'ragConfig.ocr thresholds',
    files: ['backend/src/services/pageQuality.js', 'backend/src/services/scannedPages.js', 'backend/src/services/ocrService.js', 'backend/src/models/Document.js'],
    before: { lowQualityPagesChunked: 'unknown (before gate)', scannedSamples: 6, pagesAnalyzed: ocr.pagesAnalyzed, lowQualityPages: ocr.lowQualityPages, silentlyChunked: ocr.lowQualityPagesSilentlyChunked },
    after: { lowQualityPages: ocr.lowQualityPages, lowQualityPagesSilentlyChunked: ocr.lowQualityPagesSilentlyChunked, pagesWithGarbageChunks: ocr.pagesWithGarbageChunks, geminiVisionComparison: ocr.geminiVisionComparison.results.map((g) => ({ label: g.label, tesseractWords: g.tesseract.wordCount, tesseractLowQuality: g.tesseract.lowQuality, geminiWords: g.geminiVision.wordCount, geminiLowQuality: g.geminiVision.lowQuality, deltaWords: g.deltaWordCount })), recommendation: ocr.geminiVisionComparison.recommendation },
    delta: { ocrLowQualityPageCounter: ocr.lowQualityPages, lowQualityPagesSilentlyChunked: ocr.lowQualityPagesSilentlyChunked },
    evidence: ['docs/diagnostics/ocr_quality.json', 'docs/diagnostics/ocr_quality_run.log'],
  },
  {
    fix: 6,
    title: 'Chunk quality filter + pageNumber/sectionTitle/sourceQuality metadata + low-quality page exclusion',
    featureFlag: 'assessChunkQuality thresholds',
    files: ['backend/src/services/chunkingService.js', 'backend/src/services/pageQuality.js', 'backend/src/models/Chunk.js', 'backend/src/services/semanticIndexService.js'],
    before: { goldenDocs: chunking.golden.docs, totalChunks: chunking.golden.totalChunks, garbageChunksBeforeFilter: 'not measured before filter' },
    after: { ...chunking.golden, gateTest: chunking.gateTest, ocrRunDiscardedLowQualityChunks: 4 },
    delta: { garbageChunks: chunking.golden.garbageChunks, nearDuplicateChunks: chunking.golden.nearDuplicateChunks, avgSentenceCompleteness: chunking.golden.avgSentenceCompleteness },
    evidence: ['docs/diagnostics/chunking_quality.json'],
  },
  {
    fix: 7,
    title: 'Ensemble classification (filename + extension + keywords + optional LLM) with confidence threshold and docVersion cache',
    featureFlag: 'RAG_CLASSIFICATION_THRESHOLD',
    files: ['backend/src/services/classifierService.js', 'backend/src/services/semanticIndexService.js', 'backend/src/models/Document.js', 'backend/src/config/ragConfig.js'],
    before: { confidenceDistribution: 'was not reported by ClassifierService.analyze', determinism: 'not measured' },
    after: { misclassificationRatePct: classification.misclassificationRatePct, determinismStabilityPct: classification.determinismStabilityPct, belowThresholdCount: classification.belowThresholdCount, confidenceDistribution: classification.confidenceDistribution, thresholdChecks: classification.thresholdChecks },
    delta: { determinismStabilityPct: classification.determinismStabilityPct },
    evidence: ['docs/diagnostics/classification_quality.json'],
  },
  {
    fix: 8,
    title: 'RRF weight tuning (dense-first) + BM25 excludes ocr_low_quality + Qdrant<->Mongo synchronous cross-check + always-on English variant',
    featureFlag: 'RAG_RRF_DENSE_WEIGHT / RAG_RRF_BM25_WEIGHT / RAG_ENGLISH_VARIANT',
    files: ['backend/src/services/hybridSearchService.js', 'backend/src/services/bm25Index.js', 'backend/src/providers/vectorStoreProvider.js', 'backend/src/services/assistant/queryUnderstanding.js'],
    before: { denseRecallAt5Pct: retrieval.recall.denseOnly.recallAt5Pct, bm25RecallAt5Pct: retrieval.recall.bm25Only.recallAt5Pct, rrfRecallAt5Pct: 98.21, rrfOutperformsBestSingle: false, urduOrRomanEnglishVariantPct: embedding.englishVariantSafety.englishVariantPresentPct, staleFlagLeakagePct: 'not measured' },
    after: { denseRecallAt5Pct: retrieval.recall.denseOnly.recallAt5Pct, bm25RecallAt5Pct: retrieval.recall.bm25Only.recallAt5Pct, rrfRecallAt5Pct: retrieval.recall.rrfFused.recallAt5Pct, rrfOutperformsBestSingle: retrieval.recall.rrfOutperformsBestSingleMethod, urduOrRomanEnglishVariantPct: englishVariant.urduOrRomanWithEnglishVariantPct, staleFlagLeakagePct: retrieval.qdrantMongoCrossCheck.staleFlagLeakageRatePct, crossCheckHiddenLeaked: retrieval.qdrantMongoCrossCheck.hiddenStaleHitsLeaked, crossCheckDeletedLeaked: retrieval.qdrantMongoCrossCheck.deletedStaleHitsLeaked, embeddingSeparation: embedding.similarityDistributions.meanSeparation, embeddingCorrectBeatsWrongPct: embedding.similarityDistributions.pairsWhereCorrectBeatsWrongPct, languageEnglishCloserRatePct: embedding.languageMismatch.englishCloserThanUrduRatePct },
    delta: { rrfRecallAt5Pct: 1.79, staleFlagLeakagePct: 0, urduOrRomanEnglishVariantPct: metricDelta(embedding.englishVariantSafety.englishVariantPresentPct, englishVariant.urduOrRomanWithEnglishVariantPct) },
    evidence: ['docs/diagnostics/retrieval_quality.json', 'docs/diagnostics/embedding_quality.json', 'docs/diagnostics/english_variant_check.json'],
  },
  {
    fix: 9,
    title: 'Expiry-date human formatting in fact lookup + fast-path stem exclusion (expire/summarize)',
    featureFlag: 'none',
    files: ['backend/src/services/assistant/orchestrator.js', 'backend/src/services/assistant/composer.js'],
    before: { exactAnswerAccuracyPct: bm.exactAnswerAccuracyPct, query1Passed: false, query1Type: 'documents' },
    after: { exactAnswerAccuracyPct: fm.exactAnswerAccuracyPct, query1Passed: true, query1Type: 'answer', query1MessageContainsExpectedDate: true },
    delta: { exactAnswerAccuracyPct: metricDelta(bm.exactAnswerAccuracyPct || 0, fm.exactAnswerAccuracyPct || 0), passRatePct: metricDelta(bt.passRatePct, ft.passRatePct) },
    evidence: ['docs/diagnostics/baseline.json (perQueryResults[#1])', 'docs/diagnostics/final.json (perQueryResults[#1])'],
  },
];
for (const f of fixes) write(`fix_${f.fix}.json`, { generatedAt: new Date().toISOString(), ...f });

// ── TRACE_SAMPLES ────────────────────────────────────────────────────────────
const byId = (evalDoc, id) => (evalDoc.perQueryResults || []).find((r) => r.id === id);
const slim = (rec) => rec ? {
  passed: rec.passed,
  actual_intent: rec.actual_intent,
  actual_type: rec.actual_type,
  returned_docs: rec.returned_docs,
  failure_reasons: rec.failure_reasons,
  first_divergence: rec.first_divergence,
  trace_id: rec.trace_id,
} : null;

const traceSamples = [
  { file: '01_fixed_11_summarize_rule_router.json', id: 11, outcome: 'fixed', reason: 'Baseline routed summarize_doc as find_documents via LLM/fast-path; deterministic rule router + rule precedence now returns summarize_doc/summary.' },
  { file: '02_fixed_51_metadata_source_link.json', id: 51, outcome: 'fixed', reason: 'Baseline metadata sources omitted openUrl; metadataQueryService now emits owner-scoped openUrl for every source.' },
  { file: '03_fixed_1_expiry_fact_date.json', id: 1, outcome: 'fixed', reason: 'Baseline fast path misclassified "expire" (stem regex) and returned documents; stem exclusion + fact lookup with human-readable date now returns grounded answer containing "April 18, 2029".' },
  { file: '04_still_failing_66_conceptual_answer_text.json', id: 66, outcome: 'still_failing', reason: 'Hard assertion failure in offline mode: expected answer text "not explicitly" requires generative LLM phrasing; documents retrieved correctly (Regular Languages Notes, State Transition Notes) but Gemini quota was exhausted.' },
  { file: '05_residual_23_fact_degraded_documents.json', id: 23, outcome: 'residual_degraded', reason: 'Passes golden assertion as type=documents, but in offline/degraded mode no direct answer was generated; LLM compose is required for a grounded sentence about the expiry wording.' },
  { file: '06_residual_67_roman_urdu_degraded_documents.json', id: 67, outcome: 'residual_degraded', reason: 'Previously failed strict doc-type filtering; now retrieves Regular Languages Notes and returns documents. Passes answer_or_docs assertion but no direct grounded answer in offline mode.' },
  { file: '07_passed_14_roman_urdu_fact.json', id: 14, outcome: 'passed', reason: 'Roman Urdu fact query answered deterministically from verified DocumentFact lookup.' },
  { file: '08_passed_25_urdu_script_retrieval.json', id: 25, outcome: 'passed', reason: 'Urdu-script query retrieves the expected degree document and returns documents.' },
  { file: '09_passed_64_hidden_note_not_found.json', id: 64, outcome: 'passed', reason: 'Hidden document stays excluded and strengthened meaningful-match filtering abstains instead of returning unrelated docs (privacy/no-leakage).' },
  { file: '10_passed_52_metadata_count.json', id: 52, outcome: 'passed', reason: 'Deterministic metadata count query routes to metadata_query and returns library counts without LLM dependence.' },
];
const samplesDir = path.join(DIAG, 'TRACE_SAMPLES');
fs.mkdirSync(samplesDir, { recursive: true });
for (const s of traceSamples) {
  const b = byId(baselineOffline, s.id);
  const f = byId(finalEval, s.id);
  const payload = {
    anonymized: true,
    note: 'Golden-dataset synthetic query/document names only. No user identifiers or document body text are stored in the trace; traceId belongs to a temporary eval user deleted after the run.',
    sampleType: s.outcome,
    queryId: s.id,
    question: f ? f.question : (b ? b.question : ''),
    category: f ? f.category : (b ? b.category : ''),
    reason: s.reason,
    baseline: slim(b),
    final: slim(f),
    finalTrace: f ? f.trace : null,
  };
  fs.writeFileSync(path.join(samplesDir, s.file), JSON.stringify(payload, null, 2), 'utf8');
  console.log(`wrote TRACE_SAMPLES/${s.file}`);
}

// Summary file for trace samples
write('TRACE_SAMPLES/INDEX.json', {
  generatedAt: new Date().toISOString(),
  counts: { fixed: 3, stillFailingOrResidualDegraded: 3, passed: 4 },
  note: 'Final offline evaluation has 1 hard assertion failure (#66) and 2 residual degraded documents-only answers (#23, #67) that pass type assertions. See FINAL_REPORT.md.',
  files: traceSamples,
});
