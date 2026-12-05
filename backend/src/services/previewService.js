// Document Preview Pipeline Service: LibreOffice Office->PDF + Pure-Node MuPDF PDF->PNG
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { pathToFileURL } = require('url');

const MAX_PREVIEW_PAGES = 100;
const PREWARM_THUMBNAILS = 20;
const LIBREOFFICE_TIMEOUT_MS = 90000;
const PREVIEW_ROOT = path.resolve(__dirname, '../../uploads/previews');
const TEMP_ROOT = path.resolve(__dirname, '../../uploads/.tmp');

function resolveLibreOfficePath() {
  const envPath = (process.env.LIBREOFFICE_PATH || '').trim();
  if (envPath) {
    return fs.existsSync(envPath) ? envPath : null;
  }

  const candidates = [
    'C:\\Program Files\\LibreOffice\\program\\soffice.exe',
    'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe',
    '/usr/bin/soffice',
    '/usr/local/bin/soffice',
    '/Applications/LibreOffice.app/Contents/MacOS/soffice',
  ];

  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }

  // Fallback to PATH lookup
  const pathDirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const exeNames = process.platform === 'win32' ? ['soffice.exe', 'soffice.com'] : ['soffice'];
  for (const dir of pathDirs) {
    for (const exe of exeNames) {
      const full = path.join(dir, exe);
      if (fs.existsSync(full)) return full;
    }
  }

  return null;
}

function runExecFile(bin, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: timeoutMs, windowsHide: true }, (err, stdout, stderr) => {
      if (err) {
        err.stdout = stdout;
        err.stderr = stderr;
        return reject(err);
      }
      resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

async function getLibreOfficeVersion(sofficePath) {
  const target = sofficePath || resolveLibreOfficePath();
  if (!target) return null;
  // On Windows, soffice.com prints CLI output cleanly to stdout; fallback to soffice.exe
  const cliTarget =
    process.platform === 'win32' && target.toLowerCase().endsWith('soffice.exe') && fs.existsSync(target.slice(0, -4) + '.com')
      ? target.slice(0, -4) + '.com'
      : target;
  const { stdout } = await runExecFile(cliTarget, ['--version'], 10000);
  return stdout.trim();
}

/**
 * Convert an Office file (PPTX/DOCX/XLSX) to PDF via LibreOffice headless mode.
 * Uses a unique UserInstallation profile directory so concurrent or open LibreOffice windows never lock.
 */
async function convertToPdfWithLibreOffice(inputPath, outDir, options = {}) {
  const soffice = options.sofficePath || resolveLibreOfficePath();
  if (!soffice || !fs.existsSync(soffice)) {
    throw new Error('LibreOffice executable not found (set LIBREOFFICE_PATH or install LibreOffice).');
  }

  fs.mkdirSync(outDir, { recursive: true });
  fs.mkdirSync(TEMP_ROOT, { recursive: true });
  const profileDir = fs.mkdtempSync(path.join(TEMP_ROOT, 'lo-profile-'));
  const profileUrl = pathToFileURL(profileDir).href;
  const timeoutMs = options.timeoutMs || LIBREOFFICE_TIMEOUT_MS;
  const cliTarget = process.platform === 'win32' && soffice.toLowerCase().endsWith('soffice.exe') && fs.existsSync(soffice.slice(0, -4) + '.com')
    ? soffice.slice(0, -4) + '.com'
    : soffice;

  try {
    await runExecFile(
      cliTarget,
      [
        '--headless',
        '--nofirststartwizard',
        '--norestore',
        '--nolockcheck',
        `-env:UserInstallation=${profileUrl}`,
        '--convert-to',
        'pdf',
        '--outdir',
        outDir,
        inputPath,
      ],
      timeoutMs
    );

    const baseName = path.basename(inputPath, path.extname(inputPath));
    const pdfPath = path.join(outDir, `${baseName}.pdf`);
    if (!fs.existsSync(pdfPath) || fs.statSync(pdfPath).size === 0) {
      throw new Error(`LibreOffice did not produce non-empty PDF at ${pdfPath}`);
    }
    const header = fs.readFileSync(pdfPath).subarray(0, 4).toString('ascii');
    if (header !== '%PDF') {
      throw new Error(`Invalid PDF header produced by LibreOffice: ${header}`);
    }
    return pdfPath;
  } finally {
    try { fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); } catch (cleanupError) {
      console.warn(`[Preview] Could not remove LibreOffice profile ${profileDir}: ${cleanupError.message}`);
    }
  }
}

function getPreviewDir(docId) {
  return path.join(PREVIEW_ROOT, String(docId));
}

function alignPagesToCount(pages = [], count = 1) {
  const capped = Math.max(1, Math.min(MAX_PREVIEW_PAGES, Number(count) || 1));
  return Array.from({ length: capped }, (_, i) => {
    const page = pages[i] && (pages[i].toObject ? pages[i].toObject() : pages[i]);
    return { index: i + 1, title: page ? page.title : `Page ${i + 1}`, text: page ? page.text : '', blocks: page ? page.blocks : [] };
  });
}

function getPageImagePath(docId, pageIndex, size = 'full') {
  const safeSize = size === 'thumb' ? 'thumb' : 'full';
  const idx = parseInt(pageIndex, 10);
  if (!docId || isNaN(idx) || idx < 1 || idx > MAX_PREVIEW_PAGES) return null;
  const candidate = path.join(getPreviewDir(docId), `page-${idx}-${safeSize}.png`);
  return fs.existsSync(candidate) ? candidate : null;
}

function deletePreviewAssets(docId) {
  if (!docId) return;
  const dir = getPreviewDir(docId);
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Render thumbnails for every PDF page and the first full page. Other full pages render on demand.
 */
async function renderPdfToPngPages(pdfPath, docId) {
  const mupdf = await import('mupdf');
  const pdfBytes = fs.readFileSync(pdfPath);
  const pdfDoc = mupdf.Document.openDocument(pdfBytes, 'application/pdf');
  const totalPages = pdfDoc.countPages();
  const capped = Math.min(totalPages, MAX_PREVIEW_PAGES);

  const outDir = getPreviewDir(docId);
  fs.mkdirSync(outDir, { recursive: true });

  for (let i = 0; i < Math.min(capped, PREWARM_THUMBNAILS); i++) {
    const page = pdfDoc.loadPage(i);
    const bounds = page.getBounds();
    const pageW = Math.max(1, bounds[2] - bounds[0]);

    // Thumbnails are prewarmed; larger pages render only when selected.
    const thumbScale = Math.min(0.6, Math.max(0.2, 260 / pageW));
    const thumbPix = page.toPixmap(mupdf.Matrix.scale(thumbScale, thumbScale), mupdf.ColorSpace.DeviceRGB, false, true);
    fs.writeFileSync(path.join(outDir, `page-${i + 1}-thumb.png`), Buffer.from(thumbPix.asPNG()));
    if (i === 0) {
      const fullScale = Math.min(2.0, Math.max(1.0, 1200 / pageW));
      const fullPix = page.toPixmap(mupdf.Matrix.scale(fullScale, fullScale), mupdf.ColorSpace.DeviceRGB, false, true);
      fs.writeFileSync(path.join(outDir, 'page-1-full.png'), Buffer.from(fullPix.asPNG()));
    }
  }

  return { pageCount: capped, totalPages };
}

/**
 * Generate page-1 PNGs for an uploaded image (renders cleanly via MuPDF or direct PNG copy).
 */
async function renderImageAsPage1(imagePath, docId) {
  const outDir = getPreviewDir(docId);
  fs.mkdirSync(outDir, { recursive: true });
  const ext = path.extname(imagePath).toLowerCase();
  const raw = fs.readFileSync(imagePath);

  try {
    const mupdf = await import('mupdf');
    const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
    const doc = mupdf.Document.openDocument(raw, mime);
    const page = doc.loadPage(0);
    const bounds = page.getBounds();
    const w = Math.max(1, bounds[2] - bounds[0]);
    const fullScale = Math.min(1.5, Math.max(0.5, 1200 / w));
    const thumbScale = Math.min(0.5, Math.max(0.15, 260 / w));

    const fullPix = page.toPixmap(mupdf.Matrix.scale(fullScale, fullScale), mupdf.ColorSpace.DeviceRGB, false, true);
    fs.writeFileSync(path.join(outDir, 'page-1-full.png'), Buffer.from(fullPix.asPNG()));

    const thumbPix = page.toPixmap(mupdf.Matrix.scale(thumbScale, thumbScale), mupdf.ColorSpace.DeviceRGB, false, true);
    fs.writeFileSync(path.join(outDir, 'page-1-thumb.png'), Buffer.from(thumbPix.asPNG()));
    return { pageCount: 1, totalPages: 1 };
  } catch (_) {
    // Direct fallback if MuPDF cannot decode exotic image format
    fs.writeFileSync(path.join(outDir, 'page-1-full.png'), raw);
    fs.writeFileSync(path.join(outDir, 'page-1-thumb.png'), raw);
    return { pageCount: 1, totalPages: 1 };
  }
}

/**
 * Full preview image generation for any uploaded document (PDF, Office, or Image).
 * Never throws when LibreOffice is absent if caller wraps or checks result.
 */
async function generateDocumentPreviews(filePath, mimeType, docId) {
  if (!filePath || !fs.existsSync(filePath)) {
    throw new Error('Source file missing on disk for preview generation.');
  }

  const ext = path.extname(filePath).toLowerCase();
  const isPdf = mimeType === 'application/pdf' || ext === '.pdf';
  const isImage =
    (mimeType && mimeType.startsWith('image/')) ||
    ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp'].includes(ext);
  const isOffice =
    ['.pptx', '.ppt', '.docx', '.doc', '.xlsx', '.xls'].includes(ext) ||
    (mimeType && (mimeType.includes('presentation') || mimeType.includes('wordprocessing') || mimeType.includes('spreadsheet')));

  if (isPdf) {
    return await renderPdfToPngPages(filePath, docId);
  }

  if (isImage) {
    return await renderImageAsPage1(filePath, docId);
  }

  if (isOffice) {
    fs.mkdirSync(TEMP_ROOT, { recursive: true });
    const tmpDir = fs.mkdtempSync(path.join(TEMP_ROOT, 'lo-pdf-'));
    try {
      const pdfPath = await convertToPdfWithLibreOffice(filePath, tmpDir);
      fs.mkdirSync(getPreviewDir(docId), { recursive: true });
      fs.copyFileSync(pdfPath, path.join(getPreviewDir(docId), '_source.pdf'));
      return await renderPdfToPngPages(pdfPath, docId);
    } finally {
      try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); } catch (cleanupError) {
        console.warn(`[Preview] Could not remove conversion temp ${tmpDir}: ${cleanupError.message}`);
      }
    }
  }

  return { pageCount: 0, totalPages: 0 };
}

async function generatePagePreview(filePath, mimeType, docId, pageIndex, size = 'full') {
  const index = Number(pageIndex);
  if (!Number.isInteger(index) || index < 1 || index > MAX_PREVIEW_PAGES) throw new Error('Invalid preview page.');
  const ext = path.extname(filePath || '').toLowerCase();
  const isPdf = mimeType === 'application/pdf' || ext === '.pdf';
  const isOffice = ['.pptx', '.ppt', '.docx', '.doc', '.xlsx', '.xls'].includes(ext) ||
    (mimeType && (mimeType.includes('presentation') || mimeType.includes('wordprocessing') || mimeType.includes('spreadsheet')));
  if (!isPdf && !isOffice) throw new Error('On-demand page preview is not supported for this file.');

  const cachedPdf = path.join(getPreviewDir(docId), '_source.pdf');
  if (!isPdf && !fs.existsSync(cachedPdf)) throw new Error('Converted preview source is unavailable.');
  let pdfPath = isPdf ? filePath : cachedPdf;
  const mupdf = await import('mupdf');
  const pdfDoc = mupdf.Document.openDocument(fs.readFileSync(pdfPath), 'application/pdf');
  if (index > pdfDoc.countPages()) throw new Error('Preview page does not exist.');
  const page = pdfDoc.loadPage(index - 1);
  const bounds = page.getBounds();
  const width = Math.max(1, bounds[2] - bounds[0]);
  const scale = size === 'thumb' ? Math.min(0.6, Math.max(0.2, 260 / width)) : Math.min(2.0, Math.max(1.0, 1200 / width));
  const pix = page.toPixmap(mupdf.Matrix.scale(scale, scale), mupdf.ColorSpace.DeviceRGB, false, true);
  const outDir = getPreviewDir(docId);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, `page-${index}-${size === 'thumb' ? 'thumb' : 'full'}.png`), Buffer.from(pix.asPNG()));
}

module.exports = {
  MAX_PREVIEW_PAGES,
  PREWARM_THUMBNAILS,
  resolveLibreOfficePath,
  getLibreOfficeVersion,
  convertToPdfWithLibreOffice,
  renderPdfToPngPages,
  renderImageAsPage1,
  generateDocumentPreviews,
  generatePagePreview,
  getPageImagePath,
  deletePreviewAssets,
  alignPagesToCount,
};
