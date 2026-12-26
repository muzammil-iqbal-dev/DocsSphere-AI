#!/usr/bin/env node
/**
 * Phase 2.1 — OCR & extraction quality diagnostics.
 * Measures per page: OCR confidence, alpha ratio, word count, dictionary hit ratio,
 * Urdu-script detection, quality-gate flag, and whether low-quality pages are excluded
 * from chunking. Optionally compares tesseract.js against Gemini Vision OCR on scanned pages.
 */
const dns = require('dns');
dns.setDefaultResultOrder('ipv4first');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
require('dotenv').config({ path: path.join(__dirname, '../../.env') });
const OcrService = require('../../src/services/ocrService');
const ChunkingService = require('../../src/services/chunkingService');
const { assessPageQuality } = require('../../src/services/pageQuality');
const ragConfig = require('../../src/config/ragConfig');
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

function mimeFor(file) {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.pdf') return 'application/pdf';
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.tif' || ext === '.tiff') return 'image/tiff';
  return '';
}

function pickSamples(dir, fallbackUploads, maxFiles) {
  const supported = /\.(pdf|png|jpe?g|webp|tiff?|docx)$/i;
  let files = [];
  if (fs.existsSync(dir)) {
    files = fs.readdirSync(dir).filter((f) => supported.test(f)).map((f) => path.join(dir, f));
  }
  let source = 'testdata/real_samples';
  if (files.length === 0 && fallbackUploads) {
    const uploads = path.resolve(__dirname, '../../uploads');
    if (fs.existsSync(uploads)) {
      const all = fs.readdirSync(uploads).map((f) => path.join(uploads, f));
      const images = all.filter((f) => /\.(png|jpe?g|webp|tiff?)$/i.test(f)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs).slice(0, 3);
      const pdfs = all.filter((f) => /\.pdf$/i.test(f) && fs.statSync(f).size >= 60000 && fs.statSync(f).size <= 400000).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs).slice(0, Math.max(1, maxFiles - images.length));
      files = [...images, ...pdfs];
      source = 'backend/uploads (testdata/real_samples was empty; read-only aggregate metrics, no content stored)';
    }
  }
  return { files: files.slice(0, maxFiles), source };
}

async function geminiVisionTranscribe(file, pageIndex, isPdf) {
  const { GoogleGenerativeAI } = require('@google/generative-ai');
  const apiKey = ragConfig.llm.apiKey || process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('GEMINI_API_KEY missing');
  let base64;
  let mime = 'image/png';
  if (!isPdf) {
    const ext = path.extname(file).toLowerCase();
    mime = mimeFor(file) || 'image/png';
    base64 = fs.readFileSync(file).toString('base64');
  } else {
    const mupdf = await import('mupdf');
    const document = mupdf.Document.openDocument(fs.readFileSync(file), 'application/pdf');
    const page = document.loadPage(pageIndex);
    const [x, y, right, bottom] = page.getBounds();
    const scale = Math.min(3, 1800 / Math.max(1, right - x, bottom - y));
    const pixmap = page.toPixmap(mupdf.Matrix.scale(scale, scale), mupdf.ColorSpace.DeviceRGB, false, true);
    base64 = Buffer.from(pixmap.asPNG()).toString('base64');
    pixmap.destroy(); page.destroy(); document.destroy();
  }
  const genAI = new GoogleGenerativeAI(apiKey);
  const model = genAI.getGenerativeModel({ model: ragConfig.llm.model });
  const res = await model.generateContent([
    { inlineData: { mimeType: mime, data: base64 } },
    { text: 'Transcribe all visible text in this document image verbatim. Output only the transcribed text, no commentary. Preserve line breaks.' },
  ]);
  return res.response.text();
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const dir = args.dir ? path.resolve(process.cwd(), args.dir) : path.resolve(__dirname, '../../testdata/real_samples');
  const outputPath = args.output ? path.resolve(process.cwd(), args.output) : null;
  const { files, source } = pickSamples(dir, args['fallback-uploads'] !== '0', Number(args['max-files']) || 6);

  if (files.length === 0) {
    const emptySummary = { generatedAt: new Date().toISOString(), source: 'none', error: 'No real samples provided in testdata/real_samples/' };
    console.log('OCR quality: no sample documents found. Place files in backend/testdata/real_samples/.');
    if (outputPath) { fs.mkdirSync(path.dirname(outputPath), { recursive: true }); fs.writeFileSync(outputPath, JSON.stringify(emptySummary, null, 2)); }
    return;
  }

  const perDoc = [];
  let geminiComparisons = [];
  const geminiCandidates = [];

  for (let fi = 0; fi < files.length; fi++) {
    const file = files[fi];
    const label = `sample-${fi + 1}-${crypto.createHash('sha1').update(path.basename(file)).digest('hex').slice(0, 8)}${path.extname(file).toLowerCase()}`;
    try {
      const extracted = await getExtracted(file, { force: !!args['no-cache'] });
      const pages = extracted.structuredPages || [];
      const pageRows = (extracted.pageDiagnostics || []).map((p) => ({
        pageNo: p.pageNo,
        sourceQuality: p.sourceQuality,
        flags: p.flags || [],
        ocrLowQuality: p.sourceQuality === 'ocr_low_quality',
        ocrConfidence: p.quality?.ocrConfidence ?? 0,
        alphaRatio: p.quality?.alphaRatio ?? 0,
        wordCount: p.quality?.wordCount ?? 0,
        dictionaryHitRatio: p.quality?.dictionaryHitRatio ?? 0,
        urduRatio: p.quality?.urduRatio ?? 0,
        urduScriptDetected: !!p.quality?.urduScriptDetected,
        detectedLanguage: p.quality?.detectedLanguage || 'en',
        missingGlyphCount: p.quality?.missingGlyphCount ?? 0,
        urduRtlRepairedLines: p.quality?.urduRtlRepairedLines ?? 0,
        reasons: p.quality?.reasons || [],
      }));

      const chunkPages = pages.map((p) => ({
        pageNo: p.index || 1,
        title: p.title || '',
        text: p.text || '',
        ocrLowQuality: p.ocrLowQuality === true,
        sourceQuality: p.sourceQuality || 'text_clean',
        isOcr: p.isOcr === true,
        quality: p.quality || null,
      }));
      const chunkStats = {};
      const chunks = ChunkingService.createChunks(
        { _id: `ocr-${fi}`, userId: 'diag-user', name: label, originalName: label, type: 'Document', category: 'Other', text: extracted.text || '', ocrConfidence: extracted.confidence || 0 },
        chunkPages,
        chunkStats
      );
      const chunkedPageNumbers = new Set(chunks.map((c) => c.pageNo));
      const lowQualityPages = pageRows.filter((p) => p.ocrLowQuality);
      const lowQualityPagesChunked = lowQualityPages.filter((p) => chunkedPageNumbers.has(p.pageNo)).length;
      const urduPages = pageRows.filter((p) => p.urduRatio > 0.1);
      const urduCorrect = urduPages.filter((p) => p.urduScriptDetected && ['ur', 'mixed'].includes(p.detectedLanguage)).length;

      perDoc.push({
        label,
        kind: path.extname(file).toLowerCase(),
        sizeBytes: fs.statSync(file).size,
        extractionStatus: extracted.status,
        error: extracted.error || '',
        pageCount: extracted.pages || pages.length,
        confidence: extracted.confidence,
        lowQualityPageCount: lowQualityPages.length,
        lowQualityPagesChunked,
        lowQualityPagesSilentlyChunked: lowQualityPagesChunked > 0,
        urduPageCount: urduPages.length,
        urduScriptDetectionCorrect: urduCorrect,
        urduRtlRepairedPages: pageRows.filter((p) => p.urduRtlRepairedLines > 0).length,
        urduMissingGlyphPages: pageRows.filter((p) => p.missingGlyphCount > 0).length,
        urduMissingGlyphTotal: pageRows.reduce((s, p) => s + (p.missingGlyphCount || 0), 0),
        chunksCreated: chunks.length,
        chunksDiscardedByQualityFilter: chunkStats.stats?.discardedChunks || 0,
        pageRows,
      });

      // Collect OCR pages for optional Gemini Vision comparison (prioritize low-quality pages).
      if (args['gemini-vision'] && pages.length > 0) {
        const rowFor = (p) => pageRows.find((pr) => pr.pageNo === (p.index || 1));
        const ocrPage = pageRows.find((pr) => String(pr.sourceQuality).startsWith('ocr'));
        const lowQ = pageRows.find((pr) => pr.ocrLowQuality);
        const target = lowQ || ocrPage;
        if (target) {
          geminiCandidates.push({
            file, label, pageNo: target.pageNo,
            isPdf: mimeFor(file) === 'application/pdf',
            tesseract: target,
            priority: lowQ ? 0 : 1,
          });
        }
      }
    } catch (err) {
      perDoc.push({ label, kind: path.extname(file).toLowerCase(), error: err.message || 'extraction_failed' });
    }
  }

  // Optional Gemini Vision OCR comparison on up to 3 scanned pages, low-quality pages first.
  const orderedCandidates = geminiCandidates.sort((a, b) => a.priority - b.priority).slice(0, 3);
  for (const cand of orderedCandidates) {
    try {
      const geminiText = await geminiVisionTranscribe(cand.file, 0, cand.isPdf);
      const geminiQuality = assessPageQuality(geminiText, { ocrConfidence: 88, isOcr: true });
      geminiComparisons.push({
        label: cand.label,
        pageNo: cand.pageNo,
        tesseract: {
          wordCount: cand.tesseract.wordCount ?? 0,
          alphaRatio: cand.tesseract.alphaRatio ?? 0,
          dictionaryHitRatio: cand.tesseract.dictionaryHitRatio ?? 0,
          lowQuality: !!cand.tesseract.ocrLowQuality,
          reasons: cand.tesseract.reasons || [],
        },
        geminiVision: {
          wordCount: geminiQuality.wordCount,
          alphaRatio: geminiQuality.alphaRatio,
          dictionaryHitRatio: geminiQuality.dictionaryHitRatio,
          lowQuality: geminiQuality.lowQuality,
          reasons: geminiQuality.reasons,
          urduScriptDetected: geminiQuality.urduScriptDetected,
        },
        deltaWordCount: geminiQuality.wordCount - (cand.tesseract.wordCount ?? 0),
        deltaDictionaryHitRatio: Number((geminiQuality.dictionaryHitRatio - (cand.tesseract.dictionaryHitRatio ?? 0)).toFixed(3)),
      });
    } catch (err) {
      geminiComparisons.push({ label: cand.label, error: err.message || 'gemini_vision_failed' });
    }
  }

  const validDocs = perDoc.filter((d) => Array.isArray(d.pageRows) && d.pageRows.length > 0);
  const allPages = validDocs.flatMap((d) => d.pageRows || []);
  const lowQualityPages = allPages.filter((p) => p.ocrLowQuality);
  const ocrPages = allPages.filter((p) => p.reasons && p.reasons.length) || [];
  const successfulGemini = geminiComparisons.filter((g) => !g.error);
  let recommendation = 'Insufficient scanned pages to compare OCR engines.';
  if (successfulGemini.length > 0) {
    const geminiBetter = successfulGemini.filter((g) => (g.geminiVision.lowQuality === false && g.tesseract.lowQuality === true) || g.deltaWordCount > 20).length;
    const tesseractBetter = successfulGemini.filter((g) => (g.geminiVision.lowQuality === true && g.tesseract.lowQuality === false) || g.deltaWordCount < -20).length;
    recommendation = geminiBetter > tesseractBetter
      ? 'Gemini Vision OCR produced higher-quality text on the compared scanned pages; use it to augment/replace tesseract.js for scanned pages, keeping tesseract as offline fallback.'
      : geminiBetter < tesseractBetter
        ? 'Tesseract performed better on the compared pages; keep tesseract as primary and use Gemini Vision only for low-quality/rejected pages.'
        : 'Mixed/neutral results; keep tesseract as primary and fall back to Gemini Vision only for pages flagged ocr_low_quality.';
  }

  const summary = {
    generatedAt: new Date().toISOString(),
    sampleSource: source,
    filesAnalyzed: validDocs.length,
    filesFailed: perDoc.filter((d) => !Array.isArray(d.pageRows) || d.pageRows.length === 0).length,
    pagesAnalyzed: allPages.length,
    ocrPages: allPages.filter((p) => String(p.sourceQuality).startsWith('ocr')).length,
    textLayerPages: allPages.filter((p) => p.sourceQuality === 'text_clean').length,
    lowQualityPages: lowQualityPages.length,
    lowQualityPageReasons: lowQualityPages.reduce((acc, p) => {
      for (const r of p.reasons || []) acc[r] = (acc[r] || 0) + 1;
      return acc;
    }, {}),
    lowQualityPagesSilentlyChunked: validDocs.reduce((s, d) => s + (d.lowQualityPagesChunked || 0), 0),
    pagesWithGarbageChunks: validDocs.filter((d) => d.lowQualityPagesSilentlyChunked).length,
    urduPagesDetected: validDocs.reduce((s, d) => s + (d.urduPageCount || 0), 0),
    urduScriptDetectionCorrect: validDocs.reduce((s, d) => s + (d.urduScriptDetectionCorrect || 0), 0),
    urduRtlRepairedPages: validDocs.reduce((s, d) => s + (d.urduRtlRepairedPages || 0), 0),
    urduMissingGlyphPages: validDocs.reduce((s, d) => s + (d.urduMissingGlyphPages || 0), 0),
    urduMissingGlyphTotal: validDocs.reduce((s, d) => s + (d.urduMissingGlyphTotal || 0), 0),
    chunksCreatedTotal: validDocs.reduce((s, d) => s + (d.chunksCreated || 0), 0),
    chunksDiscardedByQualityFilterTotal: validDocs.reduce((s, d) => s + (d.chunksDiscardedByQualityFilter || 0), 0),
    metricsAggregate: {
      avgOcrConfidence: Number((allPages.reduce((s, p) => s + p.ocrConfidence, 0) / Math.max(1, allPages.length)).toFixed(1)),
      avgAlphaRatio: Number((allPages.reduce((s, p) => s + p.alphaRatio, 0) / Math.max(1, allPages.length)).toFixed(3)),
      avgWordCount: Number((allPages.reduce((s, p) => s + p.wordCount, 0) / Math.max(1, allPages.length)).toFixed(1)),
      avgDictionaryHitRatio: Number((allPages.reduce((s, p) => s + p.dictionaryHitRatio, 0) / Math.max(1, allPages.length)).toFixed(3)),
    },
    geminiVisionComparison: {
      tried: geminiComparisons.length,
      succeeded: successfulGemini.length,
      results: geminiComparisons,
      recommendation,
    },
    perDoc,
  };

  console.log(`OCR quality: docs=${summary.filesAnalyzed} pages=${summary.pagesAnalyzed} lowQuality=${summary.lowQualityPages} silentlyChunked=${summary.lowQualityPagesSilentlyChunked} urduPages=${summary.urduPagesDetected} urduDetectedCorrectly=${summary.urduScriptDetectionCorrect}`);
  console.log(`Aggregate: avgConfidence=${summary.metricsAggregate.avgOcrConfidence} avgAlphaRatio=${summary.metricsAggregate.avgAlphaRatio} avgWords=${summary.metricsAggregate.avgWordCount} avgDictHit=${summary.metricsAggregate.avgDictionaryHitRatio}`);
  if (successfulGemini.length) console.log(`Gemini Vision comparison: ${successfulGemini.length}/${geminiComparisons.length} succeeded; recommendation: ${recommendation}`);
  if (outputPath) {
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, JSON.stringify(summary, null, 2), 'utf8');
    console.log(`Wrote ${outputPath}`);
  }
}

main().catch((err) => { console.error('[ocrQuality]', err); process.exit(1); });
