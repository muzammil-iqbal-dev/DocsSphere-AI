#!/usr/bin/env node
/**
 * Verifies LibreOffice headless conversion for PPTX and DOCX on Windows/Linux/macOS.
 * Usage: npm run verify:libreoffice
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const JSZip = require('jszip');
require('dotenv').config({ path: path.join(__dirname, '../.env') });

const {
  resolveLibreOfficePath,
  getLibreOfficeVersion,
  convertToPdfWithLibreOffice,
} = require('../src/services/previewService');

async function buildSamplePptx(filePath) {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  <Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>
  <Override PartName="/ppt/slides/slide2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>
</Types>`
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
</Relationships>`
  );
  zip.file(
    'ppt/presentation.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:sldIdLst>
    <p:sldId id="256" r:id="rId1"/>
    <p:sldId id="257" r:id="rId2"/>
  </p:sldIdLst>
  <p:sldSz cx="9144000" cy="6858000"/>
</p:presentation>`
  );
  zip.file(
    'ppt/_rels/presentation.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide2.xml"/>
</Relationships>`
  );

  const makeSlide = (title, body) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld><p:spTree>
    <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
    <p:grpSpPr/>
    <p:sp>
      <p:nvSpPr><p:cNvPr id="2" name="TextBox"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
      <p:spPr><a:xfrm><a:off x="457200" y="457200"/><a:ext cx="8229600" cy="4572000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
      <p:txBody><a:bodyPr/><a:lstStyle/>
        <a:p><a:r><a:t>${title}</a:t></a:r></a:p>
        <a:p><a:r><a:t>${body}</a:t></a:r></a:p>
      </p:txBody>
    </p:sp>
  </p:spTree></p:cSld>
</p:sld>`;

  zip.file('ppt/slides/slide1.xml', makeSlide('DocSphereAI Slide 1', 'LibreOffice PPTX verification check.'));
  zip.file('ppt/slides/slide2.xml', makeSlide('DocSphereAI Slide 2', 'Second slide content for page count check.'));

  fs.writeFileSync(filePath, await zip.generateAsync({ type: 'nodebuffer' }));
}

async function buildSampleDocx(filePath) {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`
  );
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>DocSphereAI Verification Document</w:t></w:r></w:p>
    <w:p><w:r><w:t>Testing LibreOffice headless DOCX to PDF rendering.</w:t></w:r></w:p>
  </w:body>
</w:document>`
  );

  fs.writeFileSync(filePath, await zip.generateAsync({ type: 'nodebuffer' }));
}

async function main() {
  const soffice = resolveLibreOfficePath();
  if (!soffice) {
    console.error('FAIL: LibreOffice executable not found. Set LIBREOFFICE_PATH or install LibreOffice.');
    process.exit(1);
  }
  const version = await getLibreOfficeVersion(soffice);
  console.log(`Executable : ${soffice}`);
  console.log(`Version    : ${version || 'unknown'}\n`);

  const tmpRoot = path.resolve(__dirname, '../uploads/.tmp');
  fs.mkdirSync(tmpRoot, { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(tmpRoot, 'lo-verify-'));
  const mupdf = await import('mupdf');
  let allPassed = true;

  try {
    const pptxPath = path.join(tmpDir, 'sample.pptx');
    const docxPath = path.join(tmpDir, 'sample.docx');
    await buildSamplePptx(pptxPath);
    await buildSampleDocx(docxPath);

    const cases = [
      { label: 'PPTX -> PDF', input: pptxPath, expectedPages: 2 },
      { label: 'DOCX -> PDF', input: docxPath, expectedPages: 1 },
    ];

    for (const c of cases) {
      const t0 = Date.now();
      try {
        const pdfPath = await convertToPdfWithLibreOffice(c.input, tmpDir, { sofficePath: soffice });
        const bytes = fs.readFileSync(pdfPath);
        const doc = mupdf.Document.openDocument(bytes, 'application/pdf');
        const pages = doc.countPages();
        const ms = Date.now() - t0;
        const ok = bytes.length > 0 && bytes.subarray(0, 4).toString('ascii') === '%PDF' && pages === c.expectedPages;
        if (!ok) allPassed = false;
        console.log(`${ok ? 'PASS' : 'FAIL'} | ${c.label.padEnd(11)} | pages=${pages}/${c.expectedPages} | size=${bytes.length}B | ${ms}ms`);
      } catch (err) {
        allPassed = false;
        console.log(`FAIL | ${c.label.padEnd(11)} | ${Date.now() - t0}ms | ${err.message}`);
      }
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  process.exit(allPassed ? 0 : 1);
}

if (require.main === module) main();
module.exports = { buildSamplePptx, buildSampleDocx };
