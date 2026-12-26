// Embedding Provider Interface & Implementations
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { GoogleGenerativeAI, TaskType } = require('@google/generative-ai');
const ragConfig = require('../config/ragConfig');

// Opt-in on-disk embedding cache (used by evaluation/diagnostics to avoid burning daily API quota).
// Enabled only when EMBEDDING_DISK_CACHE is set; keyed by model + dimension + query/document flag + text hash.
const _diskCachePath = process.env.EMBEDDING_DISK_CACHE
  ? path.resolve(process.cwd(), process.env.EMBEDDING_DISK_CACHE)
  : '';
let _diskCache = null;
let _diskSaveTimer = null;

function _loadDiskCache() {
  if (!_diskCachePath) return null;
  if (_diskCache) return _diskCache;
  try {
    _diskCache = JSON.parse(fs.readFileSync(_diskCachePath, 'utf8'));
  } catch (_) {
    _diskCache = {};
  }
  return _diskCache;
}

function _saveDiskCacheNow() {
  if (!_diskCachePath || !_diskCache) return;
  try {
    fs.mkdirSync(path.dirname(_diskCachePath), { recursive: true });
    fs.writeFileSync(_diskCachePath, JSON.stringify(_diskCache), 'utf8');
  } catch (_) {}
}

function _saveDiskCacheSoon() {
  if (!_diskCachePath || _diskSaveTimer) return;
  _diskSaveTimer = setTimeout(() => {
    _diskSaveTimer = null;
    _saveDiskCacheNow();
  }, 400);
}

if (_diskCachePath) {
  process.on('exit', _saveDiskCacheNow);
}

function _diskKey(model, dim, isQuery, text) {
  return `${model}:${dim}:${isQuery ? 'q' : 'd'}:${crypto.createHash('sha1').update(String(text || '')).digest('hex')}`;
}

function _diskGet(model, dim, isQuery, text) {
  if (!_diskCachePath) return null;
  const cache = _loadDiskCache();
  const vec = cache[_diskKey(model, dim, isQuery, text)];
  return Array.isArray(vec) ? vec : null;
}

function _diskSet(model, dim, isQuery, text, vector) {
  if (!_diskCachePath) return;
  const cache = _loadDiskCache();
  if (Object.keys(cache).length > 5000) return;
  cache[_diskKey(model, dim, isQuery, text)] = vector;
  _saveDiskCacheSoon();
}

// LRU-style query embedding cache — avoids repeat Gemini API calls for same question
// Key: normalized text string, Value: { timestamp, vector }
const _embedCache = new Map();
const EMBED_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const EMBED_CACHE_MAX = 500; // max entries

function getCachedEmbedding(text, modelKey) {
  const key = `${modelKey}:${(text || '').trim()}`;
  const hit = _embedCache.get(key);
  if (hit && (Date.now() - hit.timestamp < EMBED_CACHE_TTL_MS)) {
    // Refresh LRU order
    _embedCache.delete(key);
    _embedCache.set(key, hit);
    return hit.vector;
  }
  return null;
}

function setCachedEmbedding(text, vector, modelKey) {
  const key = `${modelKey}:${(text || '').trim()}`;
  if (_embedCache.has(key)) {
    _embedCache.delete(key);
  } else if (_embedCache.size >= EMBED_CACHE_MAX) {
    const oldestKey = _embedCache.keys().next().value;
    _embedCache.delete(oldestKey);
  }
  _embedCache.set(key, { timestamp: Date.now(), vector });
}

function isQuotaError(error) {
  return error?.status === 429 || /\b429\b|quota exceeded|resource_exhausted/i.test(error?.message || '');
}

class EmbeddingProvider {
  /**
   * @param {string} text
   * @returns {Promise<number[]>} Array of floating point numbers
   */
  async embedQuery(text) {
    throw new Error('embedQuery must be implemented by subclass');
  }

  async embedDocument(text) {
    throw new Error('embedDocument must be implemented by subclass');
  }

  /**
   * @param {string[]} texts
   * @returns {Promise<number[][]>} Array of embedding vectors
   */
  async embedDocuments(texts) {
    throw new Error('embedDocuments must be implemented by subclass');
  }

  getModelInfo() {
    throw new Error('getModelInfo must be implemented by subclass');
  }
}

class GeminiEmbeddingProvider extends EmbeddingProvider {
  constructor(apiKey, primaryModel, fallbackModel, dimension = 768) {
    super();
    this.apiKey = apiKey || ragConfig.embedding.apiKey;
    this.primaryModel = primaryModel || ragConfig.embedding.model;
    // fallbackModel is retained for configuration compatibility but is intentionally unused.
    this.fallbackModel = fallbackModel || ragConfig.embedding.fallbackModel;
    this.dimension = dimension;
    this.activeModel = this.primaryModel;

    if (this.apiKey) this.genAI = new GoogleGenerativeAI(this.apiKey);
  }

  getModelInfo() {
    return { provider: 'gemini', model: this.primaryModel, dimension: this.dimension };
  }

  async _embed(text, isQuery) {
    if (!this.genAI) throw new Error('Gemini API key is missing. Set GEMINI_API_KEY in backend/.env');

    const payload = {
      content: { parts: [{ text }] },
      outputDimensionality: this.dimension || 768,
    };

    // Verify taskType support for gemini-embedding-2 in Google's docs.
    if (/embedding-001/i.test(this.primaryModel)) {
      payload.taskType = isQuery ? TaskType.RETRIEVAL_QUERY : TaskType.RETRIEVAL_DOCUMENT;
    }

    let lastError;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const model = this.genAI.getGenerativeModel({ model: this.primaryModel });
        const res = await model.embedContent(payload, { timeout: 15000 });
        const values = res?.embedding?.values;
        if (!Array.isArray(values) || values.length !== this.dimension || !values.every(Number.isFinite)) {
          throw new Error(`Embedding returned invalid dimension: ${values?.length}`);
        }
        return values;
      } catch (error) {
        if (isQuotaError(error)) throw error;
        lastError = error;
        if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 500 * (2 ** attempt)));
      }
    }
    throw lastError;
  }

  async embedQuery(text) {
    const modelKey = `${this.primaryModel}:${this.dimension}`;
    const cached = getCachedEmbedding(text, modelKey);
    if (cached) return cached;
    const disk = _diskGet(this.primaryModel, this.dimension, true, text);
    if (disk) {
      setCachedEmbedding(text, disk, modelKey);
      return disk;
    }
    const vector = await this._embed(text, true);
    setCachedEmbedding(text, vector, modelKey);
    _diskSet(this.primaryModel, this.dimension, true, text, vector);
    return vector;
  }

  async embedDocument(text) {
    const disk = _diskGet(this.primaryModel, this.dimension, false, text);
    if (disk) return disk;
    const vector = await this._embed(text, false);
    _diskSet(this.primaryModel, this.dimension, false, text, vector);
    return vector;
  }

  async embedDocuments(texts, signal) {
    if (!Array.isArray(texts) || texts.length === 0) return [];
    if (!this.genAI) throw new Error('Gemini API key is missing. Set GEMINI_API_KEY in backend/.env');

    const results = new Array(texts.length);
    const BATCH_SIZE = 32;
    const model = this.genAI.getGenerativeModel({ model: this.primaryModel });

    for (let i = 0; i < texts.length; i += BATCH_SIZE) {
      signal?.throwIfAborted();
      const batch = texts.slice(i, i + BATCH_SIZE);
      let batchVectors = null;

      if (typeof model.batchEmbedContents === 'function') {
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const requests = batch.map((text) => {
              const req = {
                content: { role: 'user', parts: [{ text }] },
                outputDimensionality: this.dimension || 768,
              };
              if (/embedding-001/i.test(this.primaryModel)) {
                req.taskType = TaskType.RETRIEVAL_DOCUMENT;
              }
              return req;
            });
            const res = await model.batchEmbedContents({ requests }, { timeout: 15000, signal });
            const vecs = (res && res.embeddings ? res.embeddings : []).map((e) => e && e.values);
            if (
              vecs.length === batch.length &&
              vecs.every((v) => Array.isArray(v) && v.length === this.dimension && v.every(Number.isFinite))
            ) {
              batchVectors = vecs;
              break;
            }
          } catch (_batchErr) {
            signal?.throwIfAborted();
            if (isQuotaError(_batchErr) || attempt === 1) throw _batchErr;
            if (attempt === 0) await new Promise((r) => setTimeout(r, 400));
          }
        }
      }

      if (!batchVectors) {
        // Fallback to bounded parallel embedDocument calls
        batchVectors = [];
        for (let j = 0; j < batch.length; j += 5) {
          signal?.throwIfAborted();
          const sub = batch.slice(j, j + 5);
          const embedded = await Promise.all(sub.map((text) => this.embedDocument(text)));
          batchVectors.push(...embedded);
        }
      }

      batchVectors.forEach((vector, offset) => {
        results[i + offset] = vector;
      });
    }
    return results;
  }
}

/**
 * Local Deterministic Feature Vector Provider (768-D)
 * Used as fallback when cloud API key is absent or offline.
 * Supports language-agnostic Unicode code point projections for explicitly enabled local use.
 */
class LocalFeatureEmbeddingProvider extends EmbeddingProvider {
  constructor(dimension = 768) {
    super();
    this.dimension = dimension;
  }

  getModelInfo() {
    return {
      provider: 'local_feature',
      model: 'local-multilingual-hash-768',
      dimension: this.dimension,
    };
  }

  _computeVector(text) {
    const dim = this.dimension;
    const vec = new Array(dim).fill(0);
    if (!text || text.trim().length === 0) return vec;

    const tokens = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
    for (const token of tokens) {
      let h = 2166136261;
      for (let i = 0; i < token.length; i++) {
        h ^= token.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      const idx = Math.abs(h) % dim;
      vec[idx] += 1;

      // Character n-grams for subword semantics
      if (token.length > 3) {
        for (let i = 0; i < token.length - 2; i++) {
          const tri = token.substring(i, i + 3);
          let th = 0;
          for (let j = 0; j < tri.length; j++) {
            th = (th << 5) - th + tri.charCodeAt(j);
            th |= 0;
          }
          vec[Math.abs(th) % dim] += 0.5;
        }
      }
    }

    // L2 Normalize
    let norm = 0;
    for (let i = 0; i < dim; i++) norm += vec[i] * vec[i];
    norm = Math.sqrt(norm);
    if (norm > 0) {
      for (let i = 0; i < dim; i++) vec[i] = Math.round((vec[i] / norm) * 10000) / 10000;
    }
    return vec;
  }

  async embedQuery(text) {
    return this._computeVector(text);
  }

  async embedDocument(text) {
    return this._computeVector(text);
  }

  async embedDocuments(texts) {
    return texts.map((t) => this._computeVector(t));
  }
}

let _cachedGeminiProvider = null;
let _cachedGeminiKey = '';

function getEmbeddingProvider() {
  if (ragConfig.embedding.apiKey) {
    const cacheKey = `${ragConfig.embedding.apiKey}:${ragConfig.embedding.model}:${ragConfig.embedding.dimension}`;
    if (!_cachedGeminiProvider || _cachedGeminiKey !== cacheKey) {
      _cachedGeminiProvider = new GeminiEmbeddingProvider();
      _cachedGeminiKey = cacheKey;
    }
    return _cachedGeminiProvider;
  }
  if (process.env.NODE_ENV !== 'test' && process.env.ALLOW_LOCAL_EMBEDDINGS !== '1') {
    throw new Error('GEMINI_API_KEY is missing. Set GEMINI_API_KEY or explicitly set ALLOW_LOCAL_EMBEDDINGS=1 for non-production fallback indexing.');
  }
  return new LocalFeatureEmbeddingProvider();
}

module.exports = {
  isQuotaError,
  EmbeddingProvider,
  GeminiEmbeddingProvider,
  LocalFeatureEmbeddingProvider,
  getEmbeddingProvider,
};
