// Keep the original page boundaries, including unreadable pages.
const fs = require('fs');
const path = require('path');
const { createWorker } = require('tesseract.js');
const { assessPageQuality, normalizeOcrText } = require('./pageQuality');
const { repairUrduVisualOrder, countReplacementChars } = require('./urduTextRepair');
const { transcribePageImage } = require('./visionOcr');
const metrics = require('./metricsService');

const { readHandwriting } = require('./handwritingService');

async function recognizeScan(input, data, timeoutMs, recognize = readHandwriting) {
  const printed = assessScan(data);
  if (printed.reliable) return printed;
  // A vision transcript is a draft. Never assign Tesseract's confidence to it.
  try {
    const text = stripWatermarks(await recognize(input, timeoutMs));
    if (/[\p{L}\p{N}]/u.test(text)) return { text, reliable: false, confidence: 0 };
  } catch {
    // Missing local model, timeout or invalid output: keep the existing review path.
  }
  return printed;
}
const REVIEW = 'Some pages could not be read reliably. Check the original and correct the text before summarizing or indexing.';
function stripWatermarks(value) {
  return String(value || '').split(/\r?\n/).filter(line =>
    !/^[\s\p{P}\p{S}]*(?:scanned\s+(?:with|by)\s+)?(?:cs\s*)?cam\s*scanner(?:[\s\p{P}\p{S}]+cam\s*scanner)*[\s\p{P}\p{S}]*$/iu.test(line)
  ).join('\n').trim();
}

function assessScan(data) {
  const text = normalizeOcrText(stripWatermarks(data.text));
  const confidence = Math.max(0, Math.min(100, Number(data.confidence) || 0));
  const quality = assessPageQuality(text, { ocrConfidence: confidence, isOcr: true });
  const words = text.match(/[\p{L}\p{N}]{2,}/gu) || [];
  const reliable = !quality.lowQuality
    && confidence >= (quality.thresholds?.minOcrConfidence ?? 50)
    && words.length >= 4 && new Set(words).size >= 3;
  return {
    text: reliable ? text : '',
    confidence: text ? confidence : 0,
    reliable,
    quality: { ...quality, lowQuality: !reliable, flag: reliable ? '' : 'ocr_low_quality', reasons: reliable ? [] : (quality.reasons.length ? quality.reasons : ['low_word_count']) },
  };
}

async function localWorker() {
  // Never download language files during an upload.
  const langPath = path.resolve(__dirname, '../..');
  if (!fs.existsSync(path.join(langPath, 'eng.traineddata'))) throw new Error('OCR unavailable');
  return createWorker('eng', 1, { langPath, gzip: false, cacheMethod: 'none', errorHandler: () => {} });
}

async function extractPages(filePath, pdf, progress, clean, structuredPage) {
  const mupdf = await import('mupdf');
  let document, worker;
  const pages = [];
  let sum = 0, rejected = 0, scanned = 0, lowQualityPages = 0;
  const pageDiagnostics = [];
  const started = Date.now();
  try {
    if (pdf) document = mupdf.Document.openDocument(fs.readFileSync(filePath), 'application/pdf');
    const total = pdf ? document.countPages() : 1;
    if (!total) throw new Error('No pages');
    const limit = Math.min(100, total);
    for (let i = 0; i < limit; i++) {
      if (Date.now() - started > 220000) break;
      let page, layer, pixmap;
      try {
        let text = '';
        let pageIsOcr = false;
        let pageConfidence = 95;
        let pageQuality = null;
        let rtlRepair = { repairedLines: 0, totalLines: 0, changed: false };
        let missingGlyphs = 0;
        let hasEmbeddedImage = false;
        if (pdf) {
          page = document.loadPage(i);
          layer = page.toStructuredText('preserve-images');
          const rawLayerText = stripWatermarks(layer.asText());
          missingGlyphs = countReplacementChars(rawLayerText);
          rtlRepair = repairUrduVisualOrder(rawLayerText);
          text = clean(rtlRepair.text);
          try {
            const stJson = JSON.parse(layer.asJSON());
            hasEmbeddedImage = (stJson.blocks || []).some((b) => {
              if (b.type !== 'image' || !b.bbox) return false;
              const w = b.bbox.w ?? ((b.bbox.x1 || 0) - (b.bbox.x0 || 0));
              const h = b.bbox.h ?? ((b.bbox.y1 || 0) - (b.bbox.y0 || 0));
              return w >= 40 && h >= 40;
            });
          } catch (_) {}
        }
        const needsOcr = !/[\p{L}\p{N}]/u.test(text) || hasEmbeddedImage;
        if (needsOcr) {
          scanned++;
          pageIsOcr = true;
          let input = filePath;
          if (page) {
            const [x, y, right, bottom] = page.getBounds();
            const scale = Math.min(2.5, 1800 / Math.max(1, right - x, bottom - y));
            pixmap = page.toPixmap(mupdf.Matrix.scale(scale, scale), mupdf.ColorSpace.DeviceRGB, false, true);
            input = Buffer.from(pixmap.asPNG());
          } else {
            input = fs.readFileSync(filePath);
          }

          // Prefer Vision OCR for hybrid/handwritten pages or low-confidence scans; fall back to local Tesseract
          let ocrText = '';
          let ocrConf = 0;
          const visionText = hasEmbeddedImage ? await transcribePageImage(input) : null;
          if (visionText) {
            ocrText = clean(visionText);
            ocrConf = 90;
          } else {
            worker ||= await localWorker();
            const tessRes = assessScan((await worker.recognize(input)).data);
            if (!tessRes.reliable && !hasEmbeddedImage) {
              const retryVision = await transcribePageImage(input);
              if (retryVision) {
                ocrText = clean(retryVision);
                ocrConf = 88;
              } else {
                ocrText = clean(tessRes.text);
                ocrConf = tessRes.confidence;
              }
            } else {
              ocrText = clean(tessRes.text);
              ocrConf = tessRes.confidence;
            }
          }

          if (hasEmbeddedImage && text && ocrText) {
            // Merge typed layer + embedded handwritten/image OCR without dropping either
            const typedLines = new Set(text.split(/\r?\n/).map((l) => l.trim().toLowerCase()).filter(Boolean));
            const extraLines = ocrText.split(/\r?\n/).filter((l) => !typedLines.has(l.trim().toLowerCase()));
            text = clean([text, ...extraLines].join('\n'));
            pageConfidence = Math.max(ocrConf || 75, 80);
            pageQuality = assessPageQuality(text, { ocrConfidence: pageConfidence, isOcr: false });
          } else {
            pageConfidence = ocrConf;
            text = ocrText;
            pageQuality = assessPageQuality(text, { ocrConfidence: pageConfidence, isOcr: true });
            if (pageQuality.lowQuality) {
              rejected++;
              lowQualityPages++;
              metrics.incOcrLowQualityPage(filePath);
            }
          }
<<<<<<< Updated upstream
=======
          const data = (await worker.recognize(input)).data;
          const remaining = 215000 - (Date.now() - started);
          const heartbeat = setInterval(() => progress({ current: i, total: limit, scanned, rejected }), 10000);
          let result;
          try {
            result = await recognizeScan(input, data, Math.min(90000, remaining));
          } finally {
            clearInterval(heartbeat);
          }
          if (!result.reliable) rejected++;
          text = clean(result.text);
          sum += result.confidence;
>>>>>>> Stashed changes
        } else {
          pageQuality = assessPageQuality(text, { ocrConfidence: 95, isOcr: false });
          if (pageQuality.lowQuality) {
            lowQualityPages++;
            rejected++;
            metrics.incOcrLowQualityPage(filePath);
          }
          pageConfidence = 95;
        }
        sum += pageConfidence;
        const sourceQuality = pageQuality && pageQuality.lowQuality
          ? 'ocr_low_quality'
          : pageIsOcr
            ? 'ocr_clean'
            : 'text_clean';
        const pageFlags = [];
        if (sourceQuality === 'ocr_low_quality') pageFlags.push('ocr_low_quality');
        if (rtlRepair.repairedLines > 0) pageFlags.push('urdu_rtl_repaired');
        if (missingGlyphs > 0) pageFlags.push('urdu_missing_glyphs');
        const meta = {
          quality: {
            charCount: pageQuality?.charCount ?? 0,
            wordCount: pageQuality?.wordCount ?? 0,
            alphaRatio: pageQuality?.alphaRatio ?? 0,
            symbolRatio: pageQuality?.symbolRatio ?? 0,
            dictionaryHitRatio: pageQuality?.dictionaryHitRatio ?? 0,
            urduRatio: pageQuality?.urduRatio ?? 0,
            urduScriptDetected: !!pageQuality?.urduScriptDetected,
            detectedLanguage: pageQuality?.detectedLanguage || 'en',
            ocrConfidence: pageConfidence,
            missingGlyphCount: missingGlyphs,
            urduRtlRepairedLines: rtlRepair.repairedLines,
            reasons: pageQuality?.reasons || [],
          },
          sourceQuality,
          ocrLowQuality: sourceQuality === 'ocr_low_quality',
          isOcr: pageIsOcr,
          flags: pageFlags,
        };
        pageDiagnostics.push({ pageNo: i + 1, sourceQuality, flags: meta.flags, quality: meta.quality });
        const firstHeading = text.split(/\r?\n/).map((l) => l.trim()).find((l) => l.length >= 4 && l.length <= 80 && /[\p{L}]/u.test(l));
        pages.push(structuredPage(i + 1, firstHeading || ('Page ' + (i + 1)), text, undefined, meta));
        progress({ current: i + 1, total: limit, scanned, rejected, lowQualityPages });
      } finally {
        pixmap?.destroy();
        layer?.destroy();
        page?.destroy();
      }
    }
    const text = pages.map(p => p.text).filter(Boolean).join('\n');
    const partial = pages.length !== total;
    const mostlyUnreadable = pages.length > 0 && rejected > Math.floor(pages.length / 2);
    const review = partial || mostlyUnreadable || !text;
    return {
      text, structuredPages: pages, pages: pages.length,
      confidence: Math.round(sum / Math.max(1, pages.length)),
      status: review ? 'Needs Review' : 'Ready',
      lowQualityPageCount: lowQualityPages,
      pageDiagnostics,
      error: partial ? 'Processing limit reached. Read ' + pages.length + ' of ' + total + ' pages. Review or split the original.' : review ? REVIEW : '',
    };
  } finally {
    document?.destroy();
    if (worker) await worker.terminate();
  }
}

module.exports = { recognizeScan, extractPages, stripWatermarks, assessScan, REVIEW };
