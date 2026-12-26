#!/usr/bin/env node
/* Phase 2.2 — Chunking quality diagnostics on golden docs + real samples. */
const dns = require('dns');
dns.setDefaultResultOrder('ipv4first');
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../../.env') });
const ChunkingService = require('../../src/services/chunkingService');
const { analyzeText, assessChunkQuality } = require('../../src/services/pageQuality');
const { GOLDEN_DOCS } = require('./goldenDocs');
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

function sentenceMetrics(text) {
  const trimmed = String(text || '').trim();
  const sentences = trimmed.split(/(?<=[.!?۔؟])\s+|\n+/).map((s) => s.trim()).filter((s) => s.length >= 3);
  if (sentences.length === 0) return { sentences: 0, completeSentenceRatio: 0, endsMidWordOrLine: false };
  const complete = sentences.filter((s) => /[.!?۔؟]["')\]]?$/.test(s)).length;
  const lastChar = trimmed.slice(-1);
  const endsComplete = /[.!?۔؟"')\]]$/.test(trimmed) || (trimmed.split('\n').pop() || '').trim().length >= 60;
  return {
    sentences: sentences.length,
    completeSentenceRatio: Number((complete / sentences.length).toFixed(3)),
    endsMidWordOrLine: !endsComplete && !/[A-Za-z0-9\u0600-\u06FF]$/.test(lastChar) === false && !/[.!?۔؟]/.test(lastChar),
  };
}

function jaccard(a, b) {
  const sa = new Set(analyzeText(a).normalizedText.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []);
  const sb = new Set(analyzeText(b).normalizedText.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []);
  if (!sa.size || !sb.size) return 0;
  let inter = 0;
  for (const t of sa) if (sb.has(t)) inter++;
  return inter / (sa.size + sb.size - inter);
}

function analyzeDocChunks(doc, pages = null) {
  const stats = {};
  const chunks = ChunkingService.createChunks(doc, pages, stats);
  const chunkRows = [];
  let garbage = 0, incomplete = 0, exactDup = 0, nearDup = 0, sectionTitleNonEmpty = 0;
  const hashes = new Map();
  for (let i = 0; i < chunks.length; i++) {
    const ch = chunks[i];
    const metrics = analyzeText(ch.textOriginal, { ocrConfidence: ch.ocrConfidence, isOcr: ch.sourceQuality?.startsWith('ocr') });
    const sent = sentenceMetrics(ch.textOriginal);
    const quality = assessChunkQuality(ch.textOriginal, { ocrConfidence: ch.ocrConfidence, sourceQuality: ch.sourceQuality || 'text_clean' });
    const textToGarbage = metrics.charCount > 0 ? Number(((metrics.alphaRatio + metrics.digitRatio)).toFixed(3)) : 0;
    const hash = ch.textNormalized;
    if (hashes.has(hash)) exactDup++;
    hashes.set(hash, i);
    let maxJaccard = 0;
    for (let j = 0; j < i; j++) {
      const sim = jaccard(ch.textOriginal, chunks[j].textOriginal);
      if (sim > maxJaccard) maxJaccard = sim;
    }
    if (maxJaccard >= 0.85) nearDup++;
    if (quality.lowQuality || textToGarbage < 0.5) garbage++;
    if (!sent.completeSentenceRatio || sent.completeSentenceRatio < 0.5) incomplete++;
    if ((ch.sectionTitle || '').trim()) sectionTitleNonEmpty++;
    chunkRows.push({
      chunkIndex: ch.chunkIndex,
      textLength: ch.textOriginal.length,
      pageNumber: ch.pageNumber,
      pageNo: ch.pageNo,
      sectionTitle: ch.sectionTitle || '',
      sourceQuality: ch.sourceQuality,
      hasRequiredMetadata: !!(ch.pageNumber && ch.sourceQuality),
      sentenceCompleteness: sent.completeSentenceRatio,
      endsMidLine: sent.endsMidWordOrLine,
      textToGarbageRatio: textToGarbage,
      dictionaryHitRatio: metrics.dictionaryHitRatio,
      alphaRatio: metrics.alphaRatio,
      nearDuplicateMaxJaccard: Number(maxJaccard.toFixed(3)),
      lowQuality: quality.lowQuality,
      qualityReasons: quality.reasons,
    });
  }
  const n = chunks.length || 1;
  const hasPageNumber = chunkRows.filter((c) => Number.isFinite(c.pageNumber) && c.pageNumber > 0).length;
  const hasSourceQuality = chunkRows.filter((c) => ['text_clean', 'ocr_clean', 'ocr_low_quality'].includes(c.sourceQuality)).length;
  return {
    docName: doc.name,
    chunks: chunks.length,
    chunksDiscardedByQualityFilter: stats.stats?.discardedChunks || 0,
    lowQualityPagesExcluded: (stats.stats?.skippedLowQualityPages || []).length,
    lowQualityPageNumbersExcluded: stats.stats?.skippedLowQualityPages || [],
    metadataPresence: {
      pageNumber: { present: hasPageNumber, total: chunks.length, pct: chunks.length ? Number(((hasPageNumber / chunks.length) * 100).toFixed(1)) : 100 },
      sectionTitle: { present: sectionTitleNonEmpty, total: chunks.length, pct: chunks.length ? Number(((sectionTitleNonEmpty / chunks.length) * 100).toFixed(1)) : 100 },
      sourceQuality: { present: hasSourceQuality, total: chunks.length, pct: chunks.length ? Number(((hasSourceQuality / chunks.length) * 100).toFixed(1)) : 100 },
    },
    garbageChunks: garbage,
    incompleteSentenceChunks: incomplete,
    exactDuplicateChunks: exactDup,
    nearDuplicateChunks: nearDup,
    duplicateRatio: Number((exactDup / n).toFixed(3)),
    nearDuplicateRatio: Number((nearDup / n).toFixed(3)),
    avgSentenceCompleteness: Number((chunkRows.reduce((s, c) => s + c.sentenceCompleteness, 0) / n).toFixed(3)),
    avgTextToGarbageRatio: Number((chunkRows.reduce((s, c) => s + c.textToGarbageRatio, 0) / n).toFixed(3)),
    chunkRows,
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const outputPath = args.output ? path.resolve(process.cwd(), args.output) : null;
  const samplesOnly = !!args['samples-only'];
  const maxSampleFiles = Number(args['max-files']) || 20;
  const docs = samplesOnly ? [] : GOLDEN_DOCS.map((d) => ({ ...d, _id: `golden-${d.originalName}`, userId: 'diagnostic-user' }));
  const results = [];
  for (const doc of docs) {
    const res = analyzeDocChunks(doc);
    results.push(res);
  }

  // Real extracted samples from testdata/real_samples (cached OCR results).
  const samplesDir = path.resolve(__dirname, '../../testdata/real_samples');
  const sampleFiles = fs.existsSync(samplesDir)
    ? fs.readdirSync(samplesDir).filter((f) => /\.(pdf|png|jpe?g|webp|tiff?|docx)$/i.test(f)).sort()
    : [];
  const sampleResults = [];
  for (const file of sampleFiles.slice(0, maxSampleFiles)) {
    try {
      const full = path.join(samplesDir, file);
      const extracted = await getExtracted(full, { force: !!args['no-cache'] });
      const pages = (extracted.structuredPages || []).map((p) => ({
        pageNo: p.index || 1,
        title: p.title || '',
        text: p.text || '',
        ocrLowQuality: p.ocrLowQuality === true,
        sourceQuality: p.sourceQuality || 'text_clean',
        isOcr: p.isOcr === true,
        quality: p.quality || null,
        flags: p.flags || [],
      }));
      const doc = { _id: `real-${file}`, userId: 'diagnostic-user', name: file, originalName: file, type: 'Document', category: 'Other', text: extracted.text || '', pages };
      sampleResults.push({ file, extractionStatus: extracted.status, extractionError: extracted.error || '', ...analyzeDocChunks(doc, pages) });
    } catch (err) {
      sampleResults.push({ file, error: err.message });
    }
  }

  // Simulate low-quality page exclusion gate.
  const goodText = 'This is a clean page with readable sentences. It contains useful facts about the document owner and should be indexed normally.';
  const badText = '||| ~~ 01lI O0 #@% ^&* ### ~~~~ IIIl1 0O';
  const gatedDoc = {
    _id: 'gate-test', userId: 'diagnostic-user', name: 'Gate Test', originalName: 'gate.pdf',
    type: 'Document', category: 'Other', text: `${goodText}\n${badText}`,
    pages: [
      { pageNo: 1, text: goodText, sourceQuality: 'ocr_clean', isOcr: true, ocrLowQuality: false },
      { pageNo: 2, text: badText, sourceQuality: 'ocr_low_quality', isOcr: true, ocrLowQuality: true, flags: ['ocr_low_quality'] },
    ],
  };
  const gatedChunks = ChunkingService.createChunks(gatedDoc, gatedDoc.pages);
  const gateTest = {
    chunksFromGoodPage: gatedChunks.length,
    chunksFromBadPage: gatedChunks.filter((c) => c.pageNo === 2 || /0O/.test(c.textOriginal)).length,
    lowQualityPageExcluded: gatedChunks.every((c) => c.pageNo === 1),
    metadata: gatedChunks.map((c) => ({ pageNumber: c.pageNumber, sectionTitle: c.sectionTitle, sourceQuality: c.sourceQuality })),
  };

  const totalChunks = results.reduce((s, r) => s + r.chunks, 0);
  const samplesSummary = {
    docs: sampleResults.filter((r) => !r.error).length,
    docsFailed: sampleResults.filter((r) => r.error).length,
    totalChunks: sampleResults.reduce((s, r) => s + (r.chunks || 0), 0),
    garbageChunks: sampleResults.reduce((s, r) => s + (r.garbageChunks || 0), 0),
    chunksDiscardedByQualityFilter: sampleResults.reduce((s, r) => s + (r.chunksDiscardedByQualityFilter || 0), 0),
    lowQualityPagesExcluded: sampleResults.reduce((s, r) => s + (r.lowQualityPagesExcluded || 0), 0),
    incompleteSentenceChunks: sampleResults.reduce((s, r) => s + (r.incompleteSentenceChunks || 0), 0),
    exactDuplicateChunks: sampleResults.reduce((s, r) => s + (r.exactDuplicateChunks || 0), 0),
    nearDuplicateChunks: sampleResults.reduce((s, r) => s + (r.nearDuplicateChunks || 0), 0),
    avgSentenceCompleteness: Number((sampleResults.reduce((s, r) => s + (r.avgSentenceCompleteness || 0), 0) / Math.max(1, sampleResults.length)).toFixed(3)),
    avgTextToGarbageRatio: Number((sampleResults.reduce((s, r) => s + (r.avgTextToGarbageRatio || 0), 0) / Math.max(1, sampleResults.length)).toFixed(3)),
    metadataPresenceAll: {
      pageNumberPct: sampleResults.length ? Number(((sampleResults.reduce((s, r) => s + (r.metadataPresence?.pageNumber.present || 0), 0) / Math.max(1, sampleResults.reduce((s, r) => s + (r.metadataPresence?.pageNumber.total || 0), 0))) * 100).toFixed(1)) : 100,
      sectionTitlePct: sampleResults.length ? Number(((sampleResults.reduce((s, r) => s + (r.metadataPresence?.sectionTitle.present || 0), 0) / Math.max(1, sampleResults.reduce((s, r) => s + (r.metadataPresence?.sectionTitle.total || 0), 0))) * 100).toFixed(1)) : 100,
      sourceQualityPct: sampleResults.length ? Number(((sampleResults.reduce((s, r) => s + (r.metadataPresence?.sourceQuality.present || 0), 0) / Math.max(1, sampleResults.reduce((s, r) => s + (r.metadataPresence?.sourceQuality.total || 0), 0))) * 100).toFixed(1)) : 100,
    },
  };
  const summary = {
    generatedAt: new Date().toISOString(),
    samplesSummary,
    golden: {
      docs: results.length,
      totalChunks,
      garbageChunks: results.reduce((s, r) => s + r.garbageChunks, 0),
      incompleteSentenceChunks: results.reduce((s, r) => s + r.incompleteSentenceChunks, 0),
      exactDuplicateChunks: results.reduce((s, r) => s + r.exactDuplicateChunks, 0),
      nearDuplicateChunks: results.reduce((s, r) => s + r.nearDuplicateChunks, 0),
      avgSentenceCompleteness: Number((results.reduce((s, r) => s + r.avgSentenceCompleteness, 0) / Math.max(1, results.length)).toFixed(3)),
      avgTextToGarbageRatio: Number((results.reduce((s, r) => s + r.avgTextToGarbageRatio, 0) / Math.max(1, results.length)).toFixed(3)),
    },
    gateTest,
    samples: sampleResults,
    results,
  };

  console.log(`Chunking quality: goldenDocs=${results.length} chunks=${totalChunks} garbage=${summary.golden.garbageChunks} nearDup=${summary.golden.nearDuplicateChunks} avgCompleteness=${summary.golden.avgSentenceCompleteness} avgTextToGarbage=${summary.golden.avgTextToGarbageRatio}`);
  console.log(`Real samples: docs=${samplesSummary.docs}/${sampleResults.length} chunks=${samplesSummary.totalChunks} discardedByFilter=${samplesSummary.chunksDiscardedByQualityFilter} lowQPagesExcluded=${samplesSummary.lowQualityPagesExcluded} nearDup=${samplesSummary.nearDuplicateChunks} avgCompleteness=${samplesSummary.avgSentenceCompleteness} metadata=${JSON.stringify(samplesSummary.metadataPresenceAll)}`);
  console.log(`Low-quality page exclusion test: excluded=${gateTest.lowQualityPageExcluded} chunksGood=${gateTest.chunksFromGoodPage} chunksBad=${gateTest.chunksFromBadPage}`);
  if (outputPath) {
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, JSON.stringify(summary, null, 2), 'utf8');
    console.log(`Wrote ${outputPath}`);
  } else {
    console.log(JSON.stringify(summary.golden, null, 2));
  }
}

main().catch((err) => { console.error('[chunkingQuality]', err); process.exit(1); });
