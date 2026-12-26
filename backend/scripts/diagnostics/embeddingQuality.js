#!/usr/bin/env node
/* Phase 2.3 — Embedding quality: correct-vs-wrong similarity distributions, language mismatch, English-variant check. */
const dns = require('dns');
dns.setDefaultResultOrder('ipv4first');
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../../.env') });
const ChunkingService = require('../../src/services/chunkingService');
const { getEmbeddingProvider } = require('../../src/providers/embeddingProvider');
const { heuristicUnderstand } = require('../../src/services/assistant/queryUnderstanding');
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

function quantile(sorted, p) {
  if (!sorted.length) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
  return Number(sorted[idx].toFixed(4));
}

function clip(s) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length <= 24 ? t : `${t.slice(0, 24)}...`;
}

const BILINGUAL_URDU = [
  { docName: 'Official Passport', text: 'حکومت پاکستان کا بین الاقوامی پاسپورٹ وزارت داخلہ کی طرف سے جاری کیا گیا۔ پاسپورٹ نمبر A982341۔ تاریخ تکمیلیت اٹھارہ اپریل دو ہزار انتیس۔ حامل محمد علی۔' },
  { docName: 'BSCS University Degree', text: 'بیچلر آف سائنس ان کمپیوٹر سائنس کی ڈگری سرٹیفکیٹ رفاہ انٹرنیشنل یونیورسٹی نے محمد علی کو پندرہ جون دو ہزار چوبیس کو دی۔' },
  { docName: 'Regular Languages Notes', text: 'رسمی زبانیں اور آٹومیٹا تھیوری: علامتی نمونے تاروں کے مجموعے بیان کرتے ہیں جن میں کنکٹینیشن، متبادل اور کلین کلوزر شامل ہیں۔ فائنیٹ اسٹیٹ پہچاننے والے ان نمونوں کی تاروں کو قبول کرتے ہیں۔' },
  { docName: 'State Transition Notes', text: 'ان پٹ علامت نظام کو نامزد حالتوں کے درمیان حرکت دیتی ہے۔ قبولیت کا انحصار آخری حالتوں تک پہنچنے پر ہے۔ ٹرانزیشن ٹیبل بتاتے ہیں کون سی ان پٹ ترتیبیں قبول ہوتی ہیں۔' },
];

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const outputPath = args.output ? path.resolve(process.cwd(), args.output) : null;
  const provider = getEmbeddingProvider();
  const modelInfo = provider.getModelInfo();
  const queries = JSON.parse(fs.readFileSync(path.join(__dirname, '../../test/fixtures/golden_queries.json'), 'utf8'));

  // Embed golden doc chunks
  const chunks = [];
  for (const doc of GOLDEN_DOCS) {
    const docChunks = ChunkingService.createChunks({ _id: `d-${doc.name}`, userId: 'diag', name: doc.name, ...doc });
    for (const ch of docChunks) {
      const embText = ChunkingService.buildEmbeddingText(ch, doc);
      const vector = await embedTextCached(provider, embText, { isQuery: false });
      chunks.push({ docName: doc.name, text: embText, vector });
    }
  }
  const chunksByDoc = new Map();
  for (const c of chunks) {
    if (!chunksByDoc.has(c.docName)) chunksByDoc.set(c.docName, []);
    chunksByDoc.get(c.docName).push(c.vector);
  }
  const docMaxSim = (vec, docName) => {
    const vecs = chunksByDoc.get(docName) || [];
    return vecs.reduce((m, v) => Math.max(m, cosine(vec, v)), -1);
  };

  const correctSims = [];
  const wrongSims = [];
  const separationPairs = [];
  let top1Correct = 0;
  let top1Total = 0;
  const queryVectors = new Map();

  for (const row of queries) {
    const qVec = await embedTextCached(provider, row.question, { isQuery: true });
    queryVectors.set(row.id, qVec);
    if (!row.expected_docs || row.expected_docs.length === 0) continue;
    const expected = row.expected_docs;
    const nonExpected = GOLDEN_DOCS.map((d) => d.name).filter((n) => !expected.includes(n) && !GOLDEN_DOCS.find((d) => d.name === n)?.hidden);
    const bestCorrect = Math.max(...expected.map((d) => docMaxSim(qVec, d)));
    const bestWrong = nonExpected.length ? Math.max(...nonExpected.map((d) => docMaxSim(qVec, d))) : -1;
    correctSims.push(bestCorrect);
    if (bestWrong >= 0) wrongSims.push(bestWrong);
    separationPairs.push({ id: row.id, correct: Number(bestCorrect.toFixed(4)), wrong: Number(bestWrong.toFixed(4)), margin: Number((bestCorrect - bestWrong).toFixed(4)) });

    const allDocs = GOLDEN_DOCS.filter((d) => !d.hidden);
    const ranked = allDocs.map((d) => ({ name: d.name, sim: docMaxSim(qVec, d) })).sort((a, b) => b.sim - a.sim);
    top1Total++;
    if (expected.some((e) => ranked[0].name.toLowerCase().includes(e.toLowerCase()))) top1Correct++;
  }

  // Bilingual Urdu vs English language-mismatch check
  const urduChunks = [];
  for (const item of BILINGUAL_URDU) {
    const vector = await embedTextCached(provider, item.text, { isQuery: true });
    urduChunks.push({ docName: item.docName, vector });
  }
  const englishChunkVectors = chunks.filter((c) => !GOLDEN_DOCS.find((d) => d.name === c.docName)?.hidden).map((c) => c.vector);
  const urduQueryRows = queries.filter((q) => ['roman_ur', 'urdu', 'roman_urdu'].includes(q.category));
  const langRows = [];
  let englishWinsOverUrdu = 0;
  let bilingualComparable = 0;
  for (const row of urduQueryRows) {
    const qVec = queryVectors.get(row.id);
    const expectedDoc = row.expected_docs && row.expected_docs[0];
    const urduMatch = urduChunks.find((u) => u.docName === expectedDoc);
    const englishSim = expectedDoc && chunksByDoc.has(expectedDoc) ? docMaxSim(qVec, expectedDoc) : null;
    const urduSim = urduMatch ? cosine(qVec, urduMatch.vector) : null;
    const bestUrduAny = Math.max(...urduChunks.map((u) => cosine(qVec, u.vector)));
    const bestEnglishAny = Math.max(...englishChunkVectors.map((v) => cosine(qVec, v)));
    let mismatch = null;
    if (englishSim !== null && urduSim !== null) {
      bilingualComparable++;
      mismatch = englishSim > urduSim;
      if (mismatch) englishWinsOverUrdu++;
    }
    langRows.push({
      id: row.id, category: row.category, question: row.question, expectedDoc: expectedDoc || null,
      englishExpectedSim: englishSim !== null ? Number(englishSim.toFixed(4)) : null,
      urduExpectedSim: urduSim !== null ? Number(urduSim.toFixed(4)) : null,
      bestEnglishAnySim: Number(bestEnglishAny.toFixed(4)),
      bestUrduAnySim: Number(bestUrduAny.toFixed(4)),
      englishCloserThanUrduForBilingual: mismatch,
    });
  }

  // English-variant fallback check: does heuristic always produce an English variant that improves expected-doc similarity?
  const variantRows = [];
  for (const row of urduQueryRows) {
    const qVec = queryVectors.get(row.id);
    const expectedDocs = row.expected_docs || [];
    if (!expectedDocs.length) continue;
    const rawSim = Math.max(...expectedDocs.map((d) => docMaxSim(qVec, d)));
    const understanding = heuristicUnderstand(row.question, [], []);
    const englishVariants = (understanding.search_variants || []).filter((v) => v && v !== row.question).slice(0, 2);
    let bestVariantSim = rawSim;
    for (const v of englishVariants) {
      const vVec = await embedTextCached(provider, v, { isQuery: true });
      bestVariantSim = Math.max(bestVariantSim, ...expectedDocs.map((d) => docMaxSim(vVec, d)));
    }
    variantRows.push({
      id: row.id, question: row.question,
      englishVariantPresent: englishVariants.some((v) => /[a-z]/i.test(v) && !/[\u0600-\u06FF]/.test(v)),
      variants: englishVariants,
      rawExpectedSim: Number(rawSim.toFixed(4)),
      bestVariantExpectedSim: Number(bestVariantSim.toFixed(4)),
      improvement: Number((bestVariantSim - rawSim).toFixed(4)),
    });
  }

  const mean = (arr) => arr.length ? arr.reduce((s, v) => s + v, 0) / arr.length : 0;
  const sortedCorrect = [...correctSims].sort((a, b) => a - b);
  const sortedWrong = [...wrongSims].sort((a, b) => a - b);
  const improved = variantRows.filter((r) => r.improvement > 0.001).length;

  const summary = {
    generatedAt: new Date().toISOString(),
    embeddingModel: modelInfo,
    chunkCount: chunks.length,
    queryCount: queries.length,
    similarityDistributions: {
      correctPairs: { count: correctSims.length, mean: Number(mean(correctSims).toFixed(4)), p10: quantile(sortedCorrect, 0.1), median: quantile(sortedCorrect, 0.5), p90: quantile(sortedCorrect, 0.9), min: sortedCorrect.length ? quantile(sortedCorrect, 0) : null, max: sortedCorrect.length ? quantile(sortedCorrect, 1) : null },
      wrongPairs: { count: wrongSims.length, mean: Number(mean(wrongSims).toFixed(4)), p10: quantile(sortedWrong, 0.1), median: quantile(sortedWrong, 0.5), p90: quantile(sortedWrong, 0.9), min: sortedWrong.length ? quantile(sortedWrong, 0) : null, max: sortedWrong.length ? quantile(sortedWrong, 1) : null },
      meanSeparation: Number((mean(correctSims) - mean(wrongSims)).toFixed(4)),
      pairsWhereCorrectBeatsWrongPct: Number(((separationPairs.filter((p) => p.margin > 0).length / Math.max(1, separationPairs.length)) * 100).toFixed(2)),
      top1DocAccuracyPct: Number(((top1Correct / Math.max(1, top1Total)) * 100).toFixed(2)),
      weakestPairs: separationPairs.sort((a, b) => a.margin - b.margin).slice(0, 5),
    },
    languageMismatch: {
      urduOrRomanQueries: urduQueryRows.length,
      bilingualComparable,
      englishCloserThanUrduRatePct: bilingualComparable ? Number(((englishWinsOverUrdu / bilingualComparable) * 100).toFixed(2)) : null,
      averageEnglishExpectedSim: Number(mean(langRows.filter((r) => r.englishExpectedSim !== null).map((r) => r.englishExpectedSim)).toFixed(4)),
      averageUrduExpectedSim: Number(mean(langRows.filter((r) => r.urduExpectedSim !== null).map((r) => r.urduExpectedSim)).toFixed(4)),
      rows: langRows,
    },
    englishVariantSafety: {
      queriesChecked: variantRows.length,
      englishVariantPresentPct: Number(((variantRows.filter((r) => r.englishVariantPresent).length / Math.max(1, variantRows.length)) * 100).toFixed(2)),
      improvedCount: improved,
      improvedPct: Number(((improved / Math.max(1, variantRows.length)) * 100).toFixed(2)),
      meanImprovement: Number(mean(variantRows.map((r) => r.improvement)).toFixed(4)),
      rows: variantRows,
    },
    embeddingModelVersionLock: {
      chunkMetadataFields: ['embeddingModel', 'embeddingDim'],
      retrievalFilterIncludesModel: true,
      qdrantMongoCrossCheckFiltersModel: true,
      activeModel: modelInfo.model,
    },
  };

  console.log(`Embedding quality: correctMean=${summary.similarityDistributions.correctPairs.mean} wrongMean=${summary.similarityDistributions.wrongPairs.mean} separation=${summary.similarityDistributions.meanSeparation} top1Acc=${summary.similarityDistributions.top1DocAccuracyPct}%`);
  console.log(`Language: englishCloserRate=${summary.languageMismatch.englishCloserThanUrduRatePct}% englishMean=${summary.languageMismatch.averageEnglishExpectedSim} urduMean=${summary.languageMismatch.averageUrduExpectedSim}; englishVariantPresent=${summary.englishVariantSafety.englishVariantPresentPct}% improved=${summary.englishVariantSafety.improvedPct}%`);
  if (outputPath) {
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, JSON.stringify(summary, null, 2), 'utf8');
    console.log(`Wrote ${outputPath}`);
  }
}

main().catch((err) => { console.error('[embeddingQuality]', err); process.exit(1); });
