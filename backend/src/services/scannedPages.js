// Keep the original page boundaries, including unreadable pages.
const fs = require('fs');
const path = require('path');
const { createWorker } = require('tesseract.js');

const REVIEW = 'Some pages could not be read reliably. Check the original and correct the text before summarizing or indexing.';
function stripWatermarks(value) {
  return String(value || '').split(/\r?\n/).filter(line =>
    !/^[\s\p{P}\p{S}]*(?:scanned\s+(?:with|by)\s+)?(?:cs\s*)?cam\s*scanner(?:[\s\p{P}\p{S}]+cam\s*scanner)*[\s\p{P}\p{S}]*$/iu.test(line)
  ).join('\n').trim();
}

function assessScan(data) {
  const text = stripWatermarks(data.text);
  const confidence = Math.max(0, Math.min(100, Number(data.confidence) || 0));
  const words = text.match(/[\p{L}\p{N}]{2,}/gu) || [];
  const reliable = confidence >= 75 && words.length >= 4 && new Set(words).size >= 3;
  return { text: reliable ? text : '', confidence: text ? confidence : 0, reliable };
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
  let sum = 0, rejected = 0, scanned = 0;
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
        if (pdf) {
          page = document.loadPage(i);
          layer = page.toStructuredText('');
          text = stripWatermarks(clean(layer.asText()));
        }
        if (!/[\p{L}\p{N}]/u.test(text)) {
          scanned++;
          worker ||= await localWorker();
          let input = filePath;
          if (page) {
            const [x, y, right, bottom] = page.getBounds();
            const scale = Math.min(3, 1800 / Math.max(1, right - x, bottom - y));
            pixmap = page.toPixmap(mupdf.Matrix.scale(scale, scale), mupdf.ColorSpace.DeviceGray, false, true);
            input = Buffer.from(pixmap.asPNG());
          }
          const result = assessScan((await worker.recognize(input)).data);
          if (!result.reliable) rejected++;
          text = clean(result.text);
          sum += result.confidence;
        } else {
          sum += 95;
        }
        pages.push(structuredPage(i + 1, 'Page ' + (i + 1), text));
        progress({ current: i + 1, total: limit, scanned, rejected });
      } finally {
        pixmap?.destroy();
        layer?.destroy();
        page?.destroy();
      }
    }
    const text = pages.map(p => p.text).filter(Boolean).join('\n');
    const partial = pages.length !== total;
    const review = partial || rejected > 0 || !text;
    return {
      text, structuredPages: pages, pages: pages.length,
      confidence: Math.round(sum / Math.max(1, pages.length)),
      status: review ? 'Needs Review' : 'Ready',
      error: partial ? 'Processing limit reached. Read ' + pages.length + ' of ' + total + ' pages. Review or split the original.' : review ? REVIEW : '',
    };
  } finally {
    document?.destroy();
    if (worker) await worker.terminate();
  }
}

module.exports = { extractPages, stripWatermarks, assessScan, REVIEW };
