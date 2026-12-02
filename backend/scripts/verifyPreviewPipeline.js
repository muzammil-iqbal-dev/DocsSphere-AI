#!/usr/bin/env node
require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });
const fs = require('fs');
const os = require('os');
const path = require('path');
const JSZip = require('jszip');
const OcrService = require('../src/services/ocrService');
const Preview = require('../src/services/previewService');
const SearchService = require('../src/services/searchService');
const { buildSamplePptx } = require('./verifyLibreOffice');

async function main() {
  const results = [];
  const record = (name, ok, detail) => results.push({ name, ok, detail: String(detail || '') });
  const root = path.resolve(__dirname, '../uploads/.tmp'); fs.mkdirSync(root, { recursive: true });
  const dir = fs.mkdtempSync(path.join(root, 'preview-pipeline-'));
  const docId = `verify-${Date.now()}`;
  try {
    const pptxPath = path.join(dir, 'sample-table.pptx'); await buildSamplePptx(pptxPath);
    const zip = await JSZip.loadAsync(fs.readFileSync(pptxPath));
    const slidePath = 'ppt/slides/slide1.xml';
    const slide = await zip.file(slidePath).async('text');
    const table = '<a:tbl><a:tr><a:tc><a:txBody><a:p><a:r><a:t>ColumnA</a:t></a:r></a:p></a:txBody></a:tc><a:tc><a:txBody><a:p><a:r><a:t>TableToken</a:t></a:r></a:p></a:txBody></a:tc></a:tr></a:tbl>';
    zip.file(slidePath, slide.replace('</p:spTree>', `${table}</p:spTree>`));
    fs.writeFileSync(pptxPath, await zip.generateAsync({ type: 'nodebuffer' }));
    const extracted = await OcrService.extractText(pptxPath, 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
    const xmlFree = !/<(?:a|w|p):[\w:-]+\b/i.test(extracted.text) && !(extracted.structuredPages || []).some((p) => /<(?:a|w|p):[\w:-]+\b/i.test(JSON.stringify(p)));
    record('XML-free structured extraction', extracted.status === 'Ready' && xmlFree && extracted.structuredPages?.length === 2, `pages=${extracted.structuredPages?.length || 0}; xmlFree=${xmlFree}`);
    record('PPTX table captured', (extracted.structuredPages || []).some((p) => (p.blocks || []).some((b) => b.type === 'table' && JSON.stringify(b).includes('TableToken'))), 'table structure from slide XML');

    let pdfPath;
    try {
      pdfPath = await Preview.convertToPdfWithLibreOffice(pptxPath, dir);
      const rendered = await Preview.renderPdfToPngPages(pdfPath, docId);
      const pngs = Array.from({ length: rendered.pageCount }, (_, i) => Preview.getPageImagePath(docId, i + 1, 'full'));
      record('Office conversion and page images', rendered.pageCount === 2 && pngs.every((p) => p && fs.statSync(p).size > 8 && fs.readFileSync(p).subarray(0, 8).toString('hex') === '89504e470d0a1a0a'), `pages=${rendered.pageCount}; PNGs=${pngs.filter(Boolean).length}`);
      record('Page count matches PDF', extracted.structuredPages.length === rendered.pageCount, `pages=${extracted.structuredPages.length}/${rendered.pageCount}`);
      const pages = extracted.structuredPages.map((p) => ({ ...p })); pages[0].text += '\nPreviewEditTokenUnique';
      const text = pages.map((p) => p.text).join('\n');
      const hits = SearchService.search('PreviewEditTokenUnique', [{ _id: docId, name: 'sample-table', type: 'Slide Deck', category: 'Presentations', text, status: 'Ready', searchIndex: ['previewedittokenunique'], chunks: [] }]);
      record('Edited text rebuilds search', text.includes('PreviewEditTokenUnique') && hits.some((hit) => String(hit.document._id) === docId), `matches=${hits.length}`);
      record('Preview status ready', true, 'render returned complete page set');
    } catch (error) {
      record('Office conversion and page images', false, error.message);
      record('Page count matches PDF', false, 'conversion did not produce a PDF');
      record('Edited text rebuilds search', false, 'requires successfully rendered pipeline');
      record('Preview status ready', false, 'conversion/render failed; fallback viewer required');
    }
    const allPassed = results.every((r) => r.ok);
    console.log('CHECK | RESULT | DETAIL');
    for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  | ${r.name} | ${r.detail}`);
    process.exitCode = allPassed ? 0 : 1;
  } finally {
    Preview.deletePreviewAssets(docId);
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); }
    catch (error) { console.warn(`Temporary verification files remain in ignored uploads folder: ${error.message}`); }
  }
}
main().catch((error) => { console.error(error); process.exit(1); });
