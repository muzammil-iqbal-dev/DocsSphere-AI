// Embedding Provider Interface & Implementations
const { GoogleGenerativeAI, TaskType } = require('@google/generative-ai');
const ragConfig = require('../config/ragConfig');

// LRU-style query embedding cache — avoids repeat Gemini API calls for same question
// Key: normalized text string, Value: { timestamp, vector }
const _embedCache = new Map();
const EMBED_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const EMBED_CACHE_MAX = 500; // max entries

function getCachedEmbedding(text) {
  const key = (text || '').trim();
  const hit = _embedCache.get(key);
  if (hit && (Date.now() - hit.timestamp < EMBED_CACHE_TTL_MS)) {
    // Refresh LRU order
    _embedCache.delete(key);
    _embedCache.set(key, hit);
    return hit.vector;
  }
  return null;
}

function setCachedEmbedding(text, vector) {
  const key = (text || '').trim();
  if (_embedCache.has(key)) {
    _embedCache.delete(key);
  } else if (_embedCache.size >= EMBED_CACHE_MAX) {
    const oldestKey = _embedCache.keys().next().value;
    _embedCache.delete(oldestKey);
  }
  _embedCache.set(key, { timestamp: Date.now(), vector });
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
        const res = await model.embedContent(payload);
        const values = res?.embedding?.values;
        if (!Array.isArray(values) || values.length !== this.dimension) {
          throw new Error(`Embedding returned invalid dimension: ${values?.length}`);
        }
        return values;
      } catch (error) {
        lastError = error;
        if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 500 * (2 ** attempt)));
      }
    }
    throw lastError;
  }

  async embedQuery(text) {
    const cached = getCachedEmbedding(text);
    if (cached) return cached;
    const vector = await this._embed(text, true);
    setCachedEmbedding(text, vector);
    return vector;
  }

  async embedDocument(text) {
    return this._embed(text, false);
  }

  async embedDocuments(texts) {
    const results = new Array(texts.length);
    for (let i = 0; i < texts.length; i += 5) {
      const batch = texts.slice(i, i + 5);
      const embedded = await Promise.all(batch.map((text) => this.embedDocument(text)));
      embedded.forEach((vector, offset) => { results[i + offset] = vector; });
    }
    return results;
  }
}

/**
 * Local Deterministic Feature Vector Provider (768-D)
 * Used as fallback when cloud API key is absent or offline.
 * Supports English and Urdu Unicode code point projections with a bilingual concept bridge.
 */
class LocalFeatureEmbeddingProvider extends EmbeddingProvider {
  constructor(dimension = 768) {
    super();
    this.dimension = dimension;
    this.bilingualBridge = {
      'ڈگری': 'degree academic graduation',
      'ٹرانسکرپٹ': 'transcript grades marks gpa',
      'اسناد': 'certificate transcript degree',
      'پاسپورٹ': 'passport identity travel visa',
      'شناختی': 'identity cnic card nic',
      'میعاد': 'expiry valid until date expire',
      'بل': 'bill invoice payment electricity utility',
      'تنخواہ': 'salary income payment finance',
      'ملازمت': 'job career experience resume cv',
      'یونیورسٹی': 'university college academic',
      'گریڈز': 'grades gpa marks transcript',
    };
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
    const allTokens = [...tokens];

    // Bilingual concept expansion for Urdu terms
    for (const t of tokens) {
      if (this.bilingualBridge[t]) {
        const expanded = this.bilingualBridge[t].split(/\s+/);
        allTokens.push(...expanded);
      }
    }

    for (const token of allTokens) {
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

function getEmbeddingProvider() {
  if (ragConfig.embedding.apiKey) {
    return new GeminiEmbeddingProvider();
  }
  if (process.env.NODE_ENV !== 'test' && process.env.ALLOW_LOCAL_EMBEDDINGS !== '1') {
    throw new Error('GEMINI_API_KEY is missing. Set GEMINI_API_KEY or explicitly set ALLOW_LOCAL_EMBEDDINGS=1 for non-production fallback indexing.');
  }
  return new LocalFeatureEmbeddingProvider();
}

module.exports = {
  EmbeddingProvider,
  GeminiEmbeddingProvider,
  LocalFeatureEmbeddingProvider,
  getEmbeddingProvider,
};
