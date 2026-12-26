#!/usr/bin/env node
/* Inspect real sample PDFs: page count, text-layer presence, script hints (no content stored). */
const fs = require('fs');
const path = require('path');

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

function analyzeText(text) {
  const t = String(text || '');
  const letters = (t.match(/\p{L}/gu) || []).length;
  const urdu = (t.match(/[\u0600-\u06FF]/gu) || []).length;
  const latin = (t.match(/[A-Za-z]/gu) || []).length;
  const digits = (t.match(/\p{N}/gu) || []).length;
  return { chars: t.length, letters, urdu, latin, digits, hasTextLayer: letters >= 20, urduRatio: letters ? Number((urdu / letters).toFixed(3)) : 0 };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const dir = args.dir ? path.resolve(process.cwd(), args.dir) : path.resolve(__dirname, '../../testdata/real_samples');
  const outputPath = args.output ? path.resolve(process.cwd(), args.output) : null;
  const mupdf = await import('mupdf');
  const files = fs.readdirSync(dir).filter((f) => /\.pdf$/i.test(f)).sort();
  const docs = [];
  for (const file of files) {
    const full = path.join(dir, file);
    const started = Date.now();
    const entry = { file, sizeBytes: fs.statSync(full).size, pages: 0, textLayerPages: 0, ocrPages: 0, totalChars: 0, urduPages: 0, latinPages: 0, mixedPages: 0, pageDetails: [] };
    try {
      const buf = fs.readFileSync(full);
      const document = mupdf.Document.openDocument(buf, 'application/pdf');
      entry.pages = document.countPages();
      for (let i = 0; i < entry.pages; i++) {
        let page;
        let layer;
        try {
          page = document.loadPage(i);
          layer = page.toStructuredText('');
          const text = layer.asText();
          const a = analyzeText(text);
          const pageInfo = { pageNo: i + 1, ...a };
          if (a.hasTextLayer) entry.textLayerPages++; else entry.ocrPages++;
          if (a.urdu >= 5) entry.urduPages++;
          if (a.latin >= 10) entry.latinPages++;
          if (a.urdu >= 5 && a.latin >= 10) entry.mixedPages++;
          entry.totalChars += a.chars;
          entry.pageDetails.push(pageInfo);
        } finally {
          layer?.destroy();
          page?.destroy();
        }
      }
      document.destroy();
      entry.extractionMode = entry.ocrPages === 0 ? 'text_layer' : entry.textLayerPages === 0 ? 'ocr_required' : 'mixed_text_and_ocr';
    } catch (err) {
      entry.error = err.message || 'pdf_open_failed';
    }
    entry.inspectMs = Date.now() - started;
    docs.push(entry);
    console.log(`${file}: pages=${entry.pages} textLayer=${entry.textLayerPages} ocr=${entry.ocrPages} chars=${entry.totalChars} urduPages=${entry.urduPages} mode=${entry.extractionMode || entry.error} (${entry.inspectMs}ms)`);
  }
  const summary = {
    generatedAt: new Date().toISOString(),
    directory: path.relative(path.resolve(__dirname, '../../..'), dir).replace(/\\/g, '/'),
    fileCount: docs.length,
    totalBytes: docs.reduce((s, d) => s + d.sizeBytes, 0),
    totalPages: docs.reduce((s, d) => s + d.pages, 0),
    textLayerPages: docs.reduce((s, d) => s + d.textLayerPages, 0),
    ocrPages: docs.reduce((s, d) => s + d.ocrPages, 0),
    largestFile: docs.sort((a, b) => b.sizeBytes - a.sizeBytes)[0]?.file || null,
    docs,
  };
  if (outputPath) {
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, JSON.stringify(summary, null, 2), 'utf8');
    console.log(`Wrote ${outputPath}`);
  }
}

main().catch((err) => { console.error('[realSamplesMetadata]', err); process.exit(1); });
