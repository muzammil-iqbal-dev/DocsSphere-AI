// Local (gitignored) extraction cache for real-sample diagnostics so OCR is not repeated per script.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const OcrService = require('../../src/services/ocrService');

const CACHE_DIR = path.resolve(__dirname, '../../testdata/real_samples/.extraction_cache');
const EXTRACTION_VERSION = 'v2-urdu-rtl-repair';

function mimeFor(file) {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.pdf') return 'application/pdf';
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.tif' || ext === '.tiff') return 'image/tiff';
  return '';
}

function cachePathFor(filePath) {
  const stat = fs.statSync(filePath);
  const key = crypto.createHash('sha1').update(`${path.basename(filePath)}|${stat.size}|${stat.mtimeMs}|${EXTRACTION_VERSION}`).digest('hex');
  return { key, file: path.join(CACHE_DIR, `${key}.json`) };
}

async function getExtracted(filePath, { force = false } = {}) {
  const { key, file } = cachePathFor(filePath);
  if (!force && fs.existsSync(file)) {
    try {
      const cached = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (cached && cached.key === key && cached.extracted) return { ...cached.extracted, _cache: { hit: true, key } };
    } catch (_) {}
  }
  const extracted = await OcrService.extractText(filePath, mimeFor(filePath));
  try {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ key, source: path.basename(filePath), cachedAt: new Date().toISOString(), extracted }), 'utf8');
  } catch (_) {}
  return { ...extracted, _cache: { hit: false, key } };
}

module.exports = { getExtracted, mimeFor, CACHE_DIR };
