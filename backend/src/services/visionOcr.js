// Quota-resilient, image-hash-cached Vision OCR adapter for handwritten & hybrid pages.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { GoogleGenerativeAI } = require('@google/generative-ai');
const ragConfig = require('../config/ragConfig');

const CACHE_DIR = path.resolve(__dirname, '../../.ocr_cache');
const _memCache = new Map();
let _visionCircuitOpenUntil = 0;

function hashPng(buf) {
  return crypto.createHash('sha1').update(buf).digest('hex');
}

function readDiskCache(hash) {
  try {
    const p = path.join(CACHE_DIR, `${hash}.txt`);
    if (fs.existsSync(p)) return fs.readFileSync(p, 'utf8');
  } catch (_) {}
  return null;
}

function writeDiskCache(hash, text) {
  try {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(path.join(CACHE_DIR, `${hash}.txt`), text, 'utf8');
  } catch (_) {}
}

function resolveVisionModel() {
  const configured = String(process.env.RAG_VISION_MODEL || ragConfig.llm.model || 'gemini-3.5-flash-lite').trim();
  if (/gemini-2\.5-flash/i.test(configured)) return 'gemini-3.5-flash-lite';
  return configured;
}

async function transcribePageImage(pngBuffer, options = {}) {
  if (!Buffer.isBuffer(pngBuffer) || pngBuffer.length === 0) return null;
  const hash = hashPng(pngBuffer);
  if (_memCache.has(hash)) return _memCache.get(hash);
  const disk = readDiskCache(hash);
  if (disk !== null) {
    _memCache.set(hash, disk);
    return disk;
  }

  const apiKey = process.env.GEMINI_API_KEY || ragConfig.llm.apiKey;
  if (!apiKey || Date.now() < _visionCircuitOpenUntil) return null;

  const timeoutMs = Number(options.timeoutMs || 15000);
  let timer;
  try {
    const genAI = new GoogleGenerativeAI(apiKey);
    const model = genAI.getGenerativeModel({ model: resolveVisionModel() });
    const prompt = 'Transcribe all typed and handwritten text, matrices, equations, tables, and numbers from this page verbatim. Preserve matrix rows in [ ... ] brackets and keep exact numbers. Output plain text only.';
    const res = await Promise.race([
      model.generateContent([
        { text: prompt },
        { inlineData: { mimeType: 'image/png', data: pngBuffer.toString('base64') } },
      ]),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Vision OCR timeout')), timeoutMs);
      }),
    ]);
    const text = String(res?.response?.text() || '').trim();
    if (text) {
      _memCache.set(hash, text);
      writeDiskCache(hash, text);
      return text;
    }
    return null;
  } catch (err) {
    const msg = String(err?.message || '');
    if (err?.status === 429 || /\b429\b|quota|resource_exhausted/i.test(msg)) {
      _visionCircuitOpenUntil = Date.now() + 60000;
    }
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

module.exports = { transcribePageImage, hashPng };
