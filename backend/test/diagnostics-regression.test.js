// Regression tests for Phase 1-3 diagnostics, quality gates, routing, and classification.
process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const { assessPageQuality, normalizeOcrText, assessChunkQuality } = require('../src/services/pageQuality');
const ChunkingService = require('../src/services/chunkingService');
const { ruleRoute, heuristicUnderstand } = require('../src/services/assistant/queryUnderstanding');
const { extractStrictDocTypes, docMatchesStrictTypes } = require('../src/services/assistant/docTypeMatcher');
const ClassifierService = require('../src/services/classifierService');
const VerificationService = require('../src/services/verificationService');
const metrics = require('../src/services/metricsService');
const { repairUrduVisualOrder, analyzeUrduExtraction, isReversedRtlLine, countUrduChars } = require('../src/services/urduTextRepair');

test('OCR quality gate flags garbage pages and OCR normalization repairs breaks', () => {
  const garbage = assessPageQuality('||| ~~ 01lI O0 #@% ^&* ### ~~~~ IIIl1 0O', { ocrConfidence: 30, isOcr: true });
  assert.equal(garbage.lowQuality, true);
  assert.ok(garbage.reasons.includes('low_ocr_confidence'));

  const clean = assessPageQuality('Government of Pakistan International Passport valid until April 18, 2029.', { ocrConfidence: 92, isOcr: true });
  assert.equal(clean.lowQuality, false);

  const repaired = normalizeOcrText('This is a hyphen-\nated word and a\ncontinued sentence.');
  assert.ok(repaired.includes('hyphenated'));
  assert.ok(repaired.includes('a continued sentence'));
});

test('Chunking excludes ocr_low_quality pages and attaches page/section/sourceQuality metadata', () => {
  const good = 'Clean scanned page text. It has complete sentences and useful facts for indexing.';
  const bad = '~~@@## 0O1lI ||| garbage tokens';
  const doc = {
    _id: 'doc-1', userId: 'user-1', name: 'Scanned File', type: 'Document', category: 'Other', text: `${good}\n${bad}`,
    pages: [
      { pageNo: 1, text: good, sourceQuality: 'ocr_clean', isOcr: true, ocrLowQuality: false },
      { pageNo: 2, text: bad, sourceQuality: 'ocr_low_quality', isOcr: true, ocrLowQuality: true, flags: ['ocr_low_quality'] },
    ],
  };
  const chunks = ChunkingService.createChunks(doc, doc.pages);
  assert.ok(chunks.length >= 1);
  assert.ok(chunks.every((c) => c.pageNumber === 1 && c.pageNo === 1));
  assert.ok(chunks.every((c) => c.sourceQuality === 'ocr_clean'));
  assert.ok(chunks.every((c) => typeof c.sectionTitle === 'string'));

  const low = assessChunkQuality('||| ~~ 01lI O0 #@% ^&* ### ~~~~ IIIl1 0O', { ocrConfidence: 30, sourceQuality: 'ocr_clean' });
  assert.equal(low.lowQuality, true);
});

test('Deterministic rule router handles summarize, vague, metadata, and prepare_task intents', () => {
  assert.equal(ruleRoute('Summarize my computer vision research paper').intent, 'summarize_doc');
  assert.equal(ruleRoute('doc').intent, 'unclear');
  assert.equal(ruleRoute('kya kuch expire ho raha hai').intent, 'metadata_query');
  assert.equal(ruleRoute('kya kuch expire ho raha hai').metadata_kind, 'expiring_soon');
  assert.equal(ruleRoute('documents needed to apply for a software job').intent, 'prepare_task');
  assert.equal(ruleRoute('meri degree dikhao'), null);
});

test('Heuristic understanding always emits an ASCII English variant for Urdu/Roman Urdu queries', () => {
  for (const q of ['ریسرچ پیپر کا خلاصہ بتائیں', 'meri automata theory wali file dikhao', 'پاسپورٹ کب ختم ہوگا']) {
    const u = heuristicUnderstand(q);
    const hasEnglish = (u.search_variants || []).some((v) => /[A-Za-z]{3,}/.test(v) && !/[\u0600-\u06FF]/.test(v));
    assert.ok(hasEnglish, `expected English variant for: ${q}`);
  }
});

test('Dynamic topic phrases are not treated as strict document-type filters', () => {
  const understanding = { entities: { doc_types: [] }, resolved_query: 'meri automata theory wali file dikhao' };
  const strict = extractStrictDocTypes(understanding, 'meri automata theory wali file dikhao');
  assert.deepEqual(strict, []);
  const insurance = extractStrictDocTypes({ entities: { doc_types: [] }, resolved_query: 'when does my health insurance expire?' }, 'when does my health insurance expire?');
  assert.ok(insurance.includes('health insurance'));
  assert.equal(docMatchesStrictTypes({ name: 'Health Insurance Policy', type: 'Insurance Policy', text: 'Jubilee Health Insurance' }, insurance), true);
});

test('Classification ensemble is deterministic, confidence-aware, and marks low confidence uncategorized', () => {
  const doc = {
    text: 'Government of Pakistan International Passport issued by Ministry of Interior. Passport Number A982341.',
    originalName: 'passport.pdf', name: 'Official Passport',
  };
  const a = ClassifierService.ensembleAnalyze(doc);
  const b = ClassifierService.ensembleAnalyze(doc);
  assert.equal(a.category, 'Identity');
  assert.equal(a.category, b.category);
  assert.equal(a.confidence, b.confidence);
  assert.ok(a.confidence >= 0.55);

  const ambiguous = ClassifierService.ensembleAnalyze({
    text: 'Miscellaneous notes about several unrelated items.', originalName: 'scan001.pdf', name: 'scan001',
    llmCategory: 'Academic', llmConfidence: 0.25,
  });
  assert.equal(ambiguous.category, 'uncategorized');
  assert.equal(ambiguous.belowThreshold, true);
});

test('Urdu RTL visual-order repair fixes reversed lines and leaves logical Urdu untouched', () => {
  const reversedLine = '1. تالماعم یلام روا سیف یک بلط';
  assert.equal(isReversedRtlLine(reversedLine), true);
  const repaired = repairUrduVisualOrder(reversedLine);
  assert.equal(repaired.repairedLines, 1);
  assert.ok(repaired.text.includes('معاملات'));
  assert.ok(repaired.text.includes('فیس'));

  const logicalLine = 'طلبہ کی فیس اور مالی معاملات کا ریکارڈ';
  assert.equal(isReversedRtlLine(logicalLine), false);
  assert.equal(repairUrduVisualOrder(logicalLine).text, logicalLine);

  const analysis = analyzeUrduExtraction(reversedLine + '\n2. ماظن یمیلعت لٹیجیڈ');
  assert.equal(analysis.documentLevelReversed, true);
  assert.ok(analysis.repairedLines >= 2);
});

test('Verifier logs rejection reason codes and metrics about verifier_reject_count', async () => {
  metrics.reset();
  const chunk = {
    _id: 'chunk-1', userId: 'user-1', docId: 'doc-1', hidden: false, deleted: false,
    chunkKind: 'content', textOriginal: 'Passport Number A982341. Valid until April 18, 2029.',
  };
  const res = await VerificationService.verifyGroundedAnswer(
    { answerable: true, answer_text: 'Passport is valid until April 18, 2029.', claims: [{ statement: 'Valid until April 18, 2029', chunk_id: 'chunk-1', quote: 'Valid until April 19, 2029' }] },
    'user-1', [chunk]
  );
  assert.equal(res.verified, false);
  assert.ok(res.reasons.includes('quote_not_verbatim'));
  const snap = metrics.snapshot();
  assert.ok(snap.verifier_reject_total >= 1);
  assert.ok(snap.verifier_reject_count.quote_not_verbatim >= 1);
});
