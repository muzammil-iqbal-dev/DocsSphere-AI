// Vector Store Provider Interface & Implementations
// Backed by MongoDB Atlas Vector Search + In-Memory Fallback for test harnesses
const mongoose = require('mongoose');
const Chunk = require('../models/Chunk');
const ragConfig = require('../config/ragConfig');
const bm25Index = require('../services/bm25Index');

// In-memory chunk cache — primary search path for small-to-medium collections
// Key: `${userId}:${hidden}:${deleted}:${docVersion}`, Value: { timestamp, chunks }
const _chunkCache = new Map();
const _inFlightFetches = new Map();
const CACHE_TTL_MS = 60 * 60 * 1000; // 60-minute in-memory cache (invalidated on doc upload/delete)

// For collections under this threshold, skip Atlas $vectorSearch entirely
// and use in-memory cosine similarity (< 1ms vs 15-20s on Atlas M0 free tier)
const IN_MEMORY_THRESHOLD = 2000; // chunks

function makeCacheKey(filter = {}) {
  const uid = (filter.userId || '').toString();
  const hidden = filter.hidden !== undefined ? filter.hidden : false;
  const deleted = filter.deleted !== undefined ? filter.deleted : false;
  const ver = filter.docVersion || 'all';
  return `${uid}:${hidden}:${deleted}:${ver}:${filter.embeddingModel || 'any'}:${filter.embeddingDim || 'any'}`;
}

function invalidateUserCache(userId) {
  if (!userId) return;
  bm25Index.invalidate(userId);
  const prefix = `${userId.toString()}:`;
  for (const key of _chunkCache.keys()) {
    if (key.startsWith(prefix)) {
      _chunkCache.delete(key);
    }
  }
}

class VectorStoreProvider {
  /**
   * Insert or update chunk embeddings
   * @param {Array<object>} chunks
   */
  async upsertChunks(chunks) {
    throw new Error('upsertChunks must be implemented by subclass');
  }

  /**
   * Dense vector similarity search
   * @param {number[]} queryVector
   * @param {object} filter { userId, hidden, deleted, docVersion }
   * @param {number} topK
   * @returns {Promise<Array<{chunk: object, score: number}>>}
   */
  async searchDense(queryVector, filter, topK = 10) {
    throw new Error('searchDense must be implemented by subclass');
  }

  /**
   * Delete all chunks for a document (used in UC29 and UC07 updates)
   * @param {string} docId
   * @param {string} userId
   */
  async deleteDocumentChunks(docId, userId) {
    throw new Error('deleteDocumentChunks must be implemented by subclass');
  }

  /**
   * Update lifecycle or metadata payload flags on stored document vectors
   * @param {string} docId
   * @param {string} userId
   * @param {object} flags
   */
  async setDocumentFlags(docId, userId, flags) {
    // Optional override by providers
  }

  /**
   * Health probe for the underlying vector store
   * @returns {Promise<boolean>}
   */
  async ping() {
    return true;
  }
}

class AtlasVectorStoreProvider extends VectorStoreProvider {
  /**
   * Calculates cosine similarity between two float vectors
   */
  static cosineSimilarity(a, b) {
    if (!a || !b || a.length === 0 || b.length === 0) return 0;
    let dot = 0;
    let normA = 0;
    let normB = 0;
    const len = Math.min(a.length, b.length);
    for (let i = 0; i < len; i++) {
      dot += a[i] * b[i];
      normA += a[i] * a[i];
      normB += b[i] * b[i];
    }
    const denom = Math.sqrt(normA) * Math.sqrt(normB);
    return denom > 0 ? dot / denom : 0;
  }

  async upsertChunks(chunks) {
    if (!chunks || chunks.length === 0) return [];
    const uids = new Set(chunks.map((c) => c.userId && c.userId.toString()).filter(Boolean));
    for (const uid of uids) {
      invalidateUserCache(uid);
    }
    const ops = chunks.map((c) => ({
      updateOne: {
        filter: { userId: c.userId, docId: c.docId, chunkIndex: c.chunkIndex, docVersion: c.docVersion },
        update: { $set: c },
        upsert: true,
      },
    }));
    const result = await Chunk.bulkWrite(ops);

    // Clean obsolete Mongo chunk versions after successfully staging a document's new chunks.
    const docVersions = new Map();
    for (const c of chunks) {
      docVersions.set(`${String(c.userId)}:${String(c.docId)}`, {
        userId: c.userId,
        docId: c.docId,
        docVersion: Number(c.docVersion || 1),
      });
    }
    for (const { userId, docId, docVersion } of docVersions.values()) {
      await Chunk.deleteMany({ userId, docId, docVersion: { $ne: docVersion } });
    }

    return result;
  }

  async _getCachedOrFetchChunks(mongoFilter, cacheKey) {
    const cached = _chunkCache.get(cacheKey);
    if (cached && (Date.now() - cached.timestamp < CACHE_TTL_MS)) {
      return cached.chunks;
    }

    if (_inFlightFetches.has(cacheKey)) {
      return await _inFlightFetches.get(cacheKey);
    }

    const fetchPromise = (async () => {
      // Select only fields required for dense scoring + citation/verification (~40% smaller payload)
      const rawChunks = await Chunk.find(mongoFilter)
        .select('userId docId docVersion docName category docType pageNo chunkIndex charStart charEnd textOriginal textNormalized keywords topics subjectArea chunkKind language embeddingModel embeddingDim ocrConfidence embedding')
        .maxTimeMS(25000)
        .lean();

      const hiddenVal = mongoFilter.hidden !== undefined ? mongoFilter.hidden : false;
      const deletedVal = mongoFilter.deleted !== undefined ? mongoFilter.deleted : false;
      const hydrated = rawChunks.map((ch) => ({
        ...ch,
        hidden: hiddenVal,
        deleted: deletedVal,
      }));

      _chunkCache.set(cacheKey, { timestamp: Date.now(), chunks: hydrated });
      return hydrated;
    })();

    _inFlightFetches.set(cacheKey, fetchPromise);
    try {
      return await fetchPromise;
    } finally {
      _inFlightFetches.delete(cacheKey);
    }
  }

  async searchDense(queryVector, filter = {}, topK = 10) {
    if (!Array.isArray(queryVector) || queryVector.length !== ragConfig.embedding.dimension || !queryVector.every(Number.isFinite)) {
      throw new Error(`Rejecting invalid query vector: expected ${ragConfig.embedding.dimension} finite values`);
    }
    const uid = filter.userId && mongoose.Types.ObjectId.isValid(filter.userId)
      ? new mongoose.Types.ObjectId(filter.userId)
      : filter.userId;

    const mongoFilter = {
      userId: uid,
      hidden: filter.hidden !== undefined ? filter.hidden : false,
      deleted: filter.deleted !== undefined ? filter.deleted : false,
    };
    if (filter.docVersion) {
      mongoFilter.docVersion = filter.docVersion;
    }
    if (filter.embeddingModel) mongoFilter.embeddingModel = filter.embeddingModel;
    if (filter.embeddingDim) mongoFilter.embeddingDim = filter.embeddingDim;

    // ── STEP 1: Try in-memory cache first (fastest path, < 1ms for 100s of chunks) ──
    const cacheKey = makeCacheKey(filter);
    const candidateChunks = await this._getCachedOrFetchChunks(mongoFilter, cacheKey);

    // ── STEP 2: Small/medium collection → pure in-memory cosine (< 1ms vs 15-20s Atlas M0) ──
    if (candidateChunks.length <= IN_MEMORY_THRESHOLD) {
      const scored = candidateChunks
        .filter((c) => c.embedding && c.embedding.length > 0)
        .map((chunk) => ({
          chunk,
          score: Math.round(AtlasVectorStoreProvider.cosineSimilarity(queryVector, chunk.embedding) * 10000) / 10000,
        }));
      scored.sort((a, b) => b.score - a.score);
      return scored.slice(0, topK);
    }

    // ── STEP 3: Large collection (> 2000 chunks) → Atlas $vectorSearch (fast on paid tiers) ──
    try {
      const pipeline = [
        {
          $vectorSearch: {
            index: ragConfig.vectorStore.indexName,
            path: 'embedding',
            queryVector,
            numCandidates: Math.max(topK * 10, 100),
            limit: Math.max(topK * 4, 25),
          },
        },
        { $match: mongoFilter },
        { $limit: topK },
        {
          $project: {
            _id: 1, userId: 1, docId: 1, docVersion: 1,
            docName: 1, docType: 1, category: 1, chunkIndex: 1, pageNo: 1,
            charStart: 1, charEnd: 1, textOriginal: 1, textNormalized: 1,
            topics: 1, subjectArea: 1, chunkKind: 1,
            language: 1, embeddingModel: 1, embeddingDim: 1, ocrConfidence: 1,
            score: { $meta: 'vectorSearchScore' },
          },
        },
      ];

      const results = await Chunk.collection.aggregate(pipeline).toArray();
      if (results && results.length > 0) {
        // Atlas cosine index returns (1 + cosine) / 2 — convert back to [-1, 1]
        return results.map((r) => ({
          chunk: r,
          score: typeof r.score === 'number' ? (r.score * 2 - 1) : 0,
        }));
      }
    } catch (_atlasErr) {
      // Atlas failed — fall through to in-memory fallback below
    }

    // ── STEP 4: Final fallback: in-memory on the full set ──
    const scored = candidateChunks
      .filter((c) => c.embedding && c.embedding.length > 0)
      .map((chunk) => ({
        chunk,
        score: Math.round(AtlasVectorStoreProvider.cosineSimilarity(queryVector, chunk.embedding) * 10000) / 10000,
      }));
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, topK);
  }

  async deleteDocumentChunks(docId, userId) {
    if (userId) {
      invalidateUserCache(userId);
    }
    return await Chunk.deleteMany({ docId, userId });
  }

  async setDocumentFlags(docId, userId, flags) {
    if (userId) invalidateUserCache(userId);
    if (!flags || Object.keys(flags).length === 0) return;
    await Chunk.updateMany({ docId, userId }, { $set: flags });
  }

  async ping() {
    return mongoose.connection.readyState === 1;
  }

  /**
   * Background pre-warm of active user vector caches at server startup
   * so the first Smart Search or AI Assistant query hits memory (< 1ms).
   */
  async prewarmAllUsers() {
    try {
      const userIds = await Chunk.distinct('userId', { hidden: false, deleted: false });
      for (const uid of userIds) {
        const filter = { userId: uid, hidden: false, deleted: false };
        const cacheKey = makeCacheKey(filter);
        await this._getCachedOrFetchChunks(filter, cacheKey);
      }
      if (userIds.length > 0) {
        console.log(`[VectorStore] Pre-warmed vector cache for ${userIds.length} user(s)`);
      }
    } catch (err) {
      console.warn('[VectorStore] Background cache pre-warm skipped:', err.message);
    }
  }
}

let _cachedAtlasProvider = null;
let _cachedQdrantProvider = null;
let _cachedQdrantWrapper = null;
let _warnedQdrantFallback = false;

function _logQdrantWarningOnce(err) {
  if (!_warnedQdrantFallback) {
    _warnedQdrantFallback = true;
    console.warn(`[VectorStore] Qdrant unavailable (${err.message}); falling back to AtlasVectorStoreProvider.`);
  }
}

class ResilientQdrantProvider extends VectorStoreProvider {
  constructor(qdrantProvider, atlasProvider) {
    super();
    this.qdrant = qdrantProvider;
    this.atlas = atlasProvider;
  }

  async upsertChunks(chunks) {
    try {
      return await this.qdrant.upsertChunks(chunks);
    } catch (err) {
      if (/invalid embedding|invalid dimension|embedding model|vector space|collection .* dimension/i.test(err.message || '')) throw err;
      _logQdrantWarningOnce(err);
      return await this.atlas.upsertChunks(chunks);
    }
  }

  async searchDense(queryVector, filter, topK = 10) {
    try {
      return await this.qdrant.searchDense(queryVector, filter, topK);
    } catch (err) {
      _logQdrantWarningOnce(err);
      return await this.atlas.searchDense(queryVector, filter, topK);
    }
  }

  async deleteDocumentChunks(docId, userId) {
    try {
      return await this.qdrant.deleteDocumentChunks(docId, userId);
    } catch (err) {
      _logQdrantWarningOnce(err);
      return await this.atlas.deleteDocumentChunks(docId, userId);
    }
  }

  async setDocumentFlags(docId, userId, flags) {
    try {
      await this.qdrant.setDocumentFlags(docId, userId, flags);
    } catch (err) {
      _logQdrantWarningOnce(err);
    }
  }

  async ping() {
    return await this.qdrant.ping();
  }

  async prewarmAllUsers() {
    return await this.atlas.prewarmAllUsers();
  }
}

function getVectorStoreProvider() {
  if (!_cachedAtlasProvider) {
    _cachedAtlasProvider = new AtlasVectorStoreProvider();
  }
  const configured = (process.env.RAG_VECTOR_STORE || ragConfig.vectorStore.provider || 'atlas').toLowerCase();
  if (configured === 'qdrant') {
    if (!_cachedQdrantWrapper) {
      const { QdrantVectorStoreProvider } = require('./qdrantVectorStore');
      if (!_cachedQdrantProvider) {
        _cachedQdrantProvider = new QdrantVectorStoreProvider();
      }
      _cachedQdrantWrapper = new ResilientQdrantProvider(_cachedQdrantProvider, _cachedAtlasProvider);
    }
    return _cachedQdrantWrapper;
  }
  return _cachedAtlasProvider;
}

function resetVectorStoreProviderCache() {
  _cachedAtlasProvider = null;
  _cachedQdrantProvider = null;
  _cachedQdrantWrapper = null;
  _warnedQdrantFallback = false;
}

module.exports = {
  VectorStoreProvider,
  AtlasVectorStoreProvider,
  ResilientQdrantProvider,
  getVectorStoreProvider,
  resetVectorStoreProviderCache,
  invalidateUserCache,
};

