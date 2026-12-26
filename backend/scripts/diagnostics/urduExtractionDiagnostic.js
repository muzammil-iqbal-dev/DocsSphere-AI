#!/usr/bin/env node
/* Urdu extraction diagnostic: text layer vs RTL repair vs tesseract vs Gemini Vision. Metrics only. */
const dns = require('dns');
dns.setDefaultResultOrder('ipv4first');
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../../.env') });
const { createWorker } = require('tesseract.js');
const { analyzeText, assessPageQuality } = require('../../src/services/pageQuality');
const { analyzeUrduExtraction, repairUrduVisualOrder, countUrduChars, countReplacementChars } = require('../../src/services/urduTextRepair');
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

async function renderPagePng(file, pageIndex = 0) {
  const mupdf = await import('mupdf');
  const document = mupdf.Document.openDocument(fs.readFileSync(file), 'application/pdf');
  const page = document.loadPage(pageIndex);
  const [x, y, right, bottom] = page.getBounds();
  const scale = Math.min(3, 1800 / Math.max(1, right - x, bottom - y));
  const pixmap = page.toPixmap(mupdf.Matrix.scale(scale, scale), mupdf.ColorSpace.DeviceRGB, false, true);
  const png = Buffer.from(pixmap.asPNG());
  pixmap.destroy(); page.destroy(); document.destroy();
  return png;
}

async function geminiTranscribe(png, modelName) {
  const { GoogleGenerativeAI } = require('@google/generative-ai');
  const apiKey = ragConfig.llm.apiKey || process.env.GEMINI_API_KEY;
  const genAI = new GoogleGenerativeAI(apiKey);
  const model = genAI.getGenerativeModel({ model: modelName });
  const res = await model.generateContent([
    { inlineData: { mimeType: 'image/png', data: png.toString('base64') } },
    { text: 'Transcribe all visible text in this image verbatim in the original language and script. Write Urdu in normal logical reading order (not reversed). Output only the transcribed text.' },
  ]);
  return res.response.text();
}

async function tesseractEng(png) {
  const langPath = path.resolve(__dirname, '../..');
  const worker = await createWorker('eng', 1, { langPath, gzip: false, cacheMethod: 'none', errorHandler: () => {} });
  try {
    const res = await worker.recognize(png);
    const data = res.data || {};
    const quality = assessPageQuality(data.text || '', { ocrConfidence: data.confidence || 0, isOcr: true });
    return { confidence: Number(data.confidence || 0), ...quality };
  } finally {
    await worker.terminate();
  }
}

function urduSummary(text) {
  const analysis = analyzeUrduExtraction(text);
  const metrics = analyzeText(text, { isOcr: false });
  return {
    charCount: text.length,
    urduChars: countUrduChars(text),
    replacementChars: countReplacementChars(text),
    replacementRate: analysis.replacementRate,
    wordCount: metrics.wordCount,
    alphaRatio: metrics.alphaRatio,
    dictionaryHitRatio: metrics.dictionaryHitRatio,
    urduScriptDetected: metrics.urduScriptDetected,
    detectedLanguage: metrics.detectedLanguage,
    visualOrder: analysis.textOrder,
    reversedCandidateLines: analysis.reversedCandidateLines,
    totalNonEmptyLines: analysis.totalNonEmptyLines,
    repairedLines: analysis.repairedLines,
    forwardWordHits: analysis.forwardWordHits,
    reversedWordHits: analysis.reversedWordHits,
    repairedForwardWordHits: analysis.repairedForwardWordHits,
    repairedReversedWordHits: analysis.repairedReversedWordHits,
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const outputPath = args.output ? path.resolve(process.cwd(), args.output) : null;
  const file = path.resolve(__dirname, '../../testdata/real_samples/urdu_semantic_search_test.pdf');
  const modelName = process.env.RAG_LLM_MODEL || 'gemini-3.1-flash-lite';
  const extracted = await getExtracted(file, { force: !!args['no-cache'] });
  const pages = extracted.structuredPages || [];
  const layerText = pages.map((p) => p.text || '').join('\n');
  const rawLayerTexts = [];
  const mupdf = await import('mupdf');
  {
    const document = mupdf.Document.openDocument(fs.readFileSync(file), 'application/pdf');
    for (let i = 0; i < document.countPages(); i++) {
      const page = document.loadPage(i);
      const layer = page.toStructuredText('');
      rawLayerTexts.push(layer.asText());
      layer.destroy(); page.destroy();
    }
    document.destroy();
  }
  const rawLayerText = rawLayerTexts.join('\n');
  const repairedRaw = repairUrduVisualOrder(rawLayerText);

  const pageSummaries = rawLayerTexts.map((raw, i) => ({
    pageNo: i + 1,
    rawTextLayer: urduSummary(raw),
    storedPageText: urduSummary(pages[i]?.text || ''),
    pageFlags: pages[i]?.flags || [],
    pageSourceQuality: pages[i]?.sourceQuality || '',
    missingGlyphCount: pages[i]?.quality?.missingGlyphCount ?? 0,
    urduRtlRepairedLines: pages[i]?.quality?.urduRtlRepairedLines ?? 0,
  }));

  // Engine comparison on page 1 (and page 3 for more Urdu prose)
  const engineComparisons = [];
  for (const pageIndex of [0, 2]) {
    const png = await renderPagePng(file, pageIndex);
    let tess, gem;
    try {
      const t = await tesseractEng(png);
      tess = {
        engine: 'tesseract-eng', confidence: t.confidence, wordCount: t.wordCount, alphaRatio: t.alphaRatio,
        dictionaryHitRatio: t.dictionaryHitRatio, urduChars: 0, urduRatio: t.urduRatio,
        urduScriptDetected: t.urduScriptDetected, replacementChars: 0, lowQuality: t.lowQuality, reasons: t.reasons,
      };
    } catch (err) {
      tess = { engine: 'tesseract-eng', error: err.message };
    }
    try {
      const gText = await geminiTranscribe(png, modelName);
      gem = { engine: `gemini-vision:${modelName}`, ...urduSummary(gText), assessmentWithConfidence88: (() => { const q = assessPageQuality(gText, { ocrConfidence: 88, isOcr: true }); return { lowQuality: q.lowQuality, reasons: q.reasons, wordCount: q.wordCount, alphaRatio: q.alphaRatio, dictionaryHitRatio: q.dictionaryHitRatio, urduRatio: q.urduRatio, urduScriptDetected: q.urduScriptDetected }; })() };
    } catch (err) {
      gem = { engine: `gemini-vision:${modelName}`, error: (err.message || 'gemini_failed').replace(/\s+/g, ' ').slice(0, 300) };
    }
    engineComparisons.push({
      pageNo: pageIndex + 1,
      textLayerRaw: pageSummaries[pageIndex].rawTextLayer,
      storedPageText: pageSummaries[pageIndex].storedPageText,
      tesseract: tess,
      geminiVision: gem,
    });
  }

  const summary = {
    generatedAt: new Date().toISOString(),
    file: path.basename(file),
    extractionStatus: extracted.status,
    extractionMode: 'text_layer',
    pages: pages.length,
    textLayer: {
      ...urduSummary(rawLayerText),
      repairedStored: urduSummary(layerText),
      repairedRawHits: repairedRaw.repairedLines,
    },
    pageSummaries,
    engineComparisons,
    findings: {
      urduCharactersPreserved: countUrduChars(rawLayerText) > 1000,
      mojibakeOrTofu: countReplacementChars(rawLayerText) > 0,
      tofuReplacementChars: countReplacementChars(rawLayerText),
      reversedVisualOrderDetected: analyzeUrduExtraction(rawLayerText).reversedCandidateLines > 0,
      rtlRepairApplied: pages.some((p) => (p.quality?.urduRtlRepairedLines || 0) > 0),
    },
  };

  console.log(`Urdu extraction: pages=${pages.length} rawChars=${rawLayerText.length} urduChars=${countUrduChars(rawLayerText)} replacementChars=${countReplacementChars(rawLayerText)} reversedLines=${summary.textLayer.reversedCandidateLines}/${summary.textLayer.totalNonEmptyLines} repairedLines=${summary.textLayer.repairedLines} hits ${summary.textLayer.forwardWordHits}->${summary.textLayer.repairedForwardWordHits}`);
  for (const c of engineComparisons) {
    console.log(`  page ${c.pageNo}: tesseract=${c.tesseract.error ? 'ERR' : `words=${c.tesseract.wordCount} conf=${c.tesseract.confidence} urduRatio=${c.tesseract.urduRatio} lowQ=${c.tesseract.lowQuality}`} | gemini=${c.geminiVision.error ? `ERR ${c.geminiVision.error}` : `urduChars=${c.geminiVision.urduChars} words=${c.geminiVision.wordCount} fffd=${c.geminiVision.replacementChars} hits=${c.geminiVision.forwardWordHits} reversed=${c.geminiVision.visualOrder}`}`);
  }
  if (outputPath) {
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, JSON.stringify(summary, null, 2), 'utf8');
    console.log(`Wrote ${outputPath}`);
  }
}

main().catch((err) => { console.error('[urduExtractionDiagnostic]', err); process.exit(1); });
