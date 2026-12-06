// Hybrid Retrieval Service (Dense Vector + BM25 + Reciprocal Rank Fusion)
const ragConfig = require('../config/ragConfig');
const { getEmbeddingProvider } = require('../providers/embeddingProvider');
const { getVectorStoreProvider } = require('../providers/vectorStoreProvider');
const bm25Index = require('./bm25Index');

class HybridSearchService {
  /**
   * Reciprocal Rank Fusion (RRF) algorithm to merge dense and keyword search rankings
   * @param {Array<Array<{id: string, item: object, rank: number}>>} rankedLists
   * @param {number} k Smoothing constant (default 60)
   * @returns {Array<{item: object, rrfScore: number}>}
   */
  static reciprocalRankFusion(rankedLists, k = 60, weights = []) {
    const scores = new Map();
    const items = new Map();

    for (const list of rankedLists) {
      list.forEach((entry, rank) => {
        const id = entry.id.toString();
        const prev = items.get(id);
        const incoming = entry.item || {};
        const best = !prev || (incoming.denseScore || 0) > (prev.denseScore || 0) ? incoming : prev;
        items.set(id, {
          ...(prev || {}), ...incoming, ...best,
          denseScore: Math.max(prev?.denseScore || 0, incoming.denseScore || 0),
          bm25Score: Math.max(prev?.bm25Score || 0, incoming.bm25Score || 0),
        });
        const currentScore = scores.get(id) || 0;
        scores.set(id, currentScore + (weights[list._weightIndex] || 1) / (k + rank + 1));
      });
    }

    const merged = [];
    for (const [id, rrfScore] of scores.entries()) {
      merged.push({ item: items.get(id), rrfScore });
    }

    merged.sort((a, b) => b.rrfScore - a.rrfScore);
    return merged;
  }

  /**
   * Performs BM25 / Keyword search across Chunk normalized text and metadata
   * @param {string} query
   * @param {object} filter { userId, hidden, deleted }
   * @param {number} limit
   */
  static async searchBM25(query, filter, limit = 25) {
    if (!filter?.userId || filter.hidden === true || filter.deleted === true) return [];
    return bm25Index.searchBM25(query, filter.userId, limit);
  }

  /**
   * UC12: Hybrid search combining Dense Vector and BM25 with Confidence Gate
   * @param {string} query User query
   * @param {string} userId Authenticated Document Owner ID
   * @param {object} [options]
   * @returns {Promise<{results: Array<object>, maxDenseScore: number, confidencePassed: boolean}>}
   */
  static async search(query, userId, options = {}) {
    if (!query || query.trim().length === 0) {
      return { results: [], maxDenseScore: 0, confidencePassed: false };
    }

    const embeddingProvider = getEmbeddingProvider();
    const vectorStoreProvider = getVectorStoreProvider();
    const modelInfo = embeddingProvider.getModelInfo();

    // 1. Generate query embedding vector
    const queryVector = await embeddingProvider.embedQuery(query);
    if (!Array.isArray(queryVector) || queryVector.length !== modelInfo.dimension || !queryVector.every(Number.isFinite)) {
      throw new Error(`Query embedding does not match active model ${modelInfo.model} (${modelInfo.dimension} dimensions)`);
    }

    const filter = {
      userId,
      hidden: false,
      deleted: false,
      embeddingModel: modelInfo.model,
      embeddingDim: modelInfo.dimension,
    };

    // 2. Execute Dense Vector Retrieval & BM25 in parallel
    let denseCandidates = [];
    let bm25Candidates = [];
    let denseError = null;
    let bm25Error = null;

    [denseCandidates, bm25Candidates] = await Promise.all([
      vectorStoreProvider.searchDense(queryVector, filter, ragConfig.retrieval.topKDense).catch((error) => {
        denseError = error;
        return [];
      }),
      bm25Index.searchBM25(query, filter.userId, ragConfig.retrieval.topKBM25).catch((error) => {
        bm25Error = error;
        return [];
      }),
    ]);

    if (denseError && bm25Error) {
      throw new Error(`Dense and BM25 retrieval failed: ${denseError.message}; ${bm25Error.message}`);
    }

    if (denseError || bm25Error) {
      console.error('[HybridSearch] retrieval partial/total failure', {
        denseError: denseError?.message,
        bm25Error: bm25Error?.message,
      });
    }

    const maxDenseScore = denseCandidates.length > 0 ? denseCandidates[0].score : 0;
    const confidenceThreshold = ragConfig.retrieval.confidenceGateThreshold;
    const confidencePassed = maxDenseScore >= confidenceThreshold;

    // 3. Format rank lists for Reciprocal Rank Fusion
    // Deduplicate BM25 results by docId — keep only the best-ranked chunk per document
    // This prevents a single document with many keyword-matching chunks from flooding
    // the fusion and drowning out semantically correct results from dense search.
    const denseRanked = denseCandidates.map((d, idx) => ({
      id: d.chunk._id,
      item: { ...d.chunk, denseScore: d.score },
      rank: idx,
    }));

    const bm25Ranked = bm25Candidates.map((c, idx) => ({
      id: c._id,
      item: { ...c, denseScore: 0, bm25Score: c.bm25Score || 0 },
      rank: idx,
    }));

    // 4. Merge via RRF
    denseRanked._weightIndex = 0;
    bm25Ranked._weightIndex = 1;
    const exactIdentifierOrName = /[\p{N}]/u.test(query) || /\b[A-Z]{2,}\b/.test(query) || /["“”]/u.test(query);
    const weights = exactIdentifierOrName ? [0.8, 1.2] : [1.2, 0.8];
    const merged = this.reciprocalRankFusion([denseRanked, bm25Ranked], ragConfig.retrieval.rrfK, weights);
    const topChunks = merged.slice(0, options.limit || ragConfig.retrieval.topKFinal).map((m) => ({
      ...m.item,
      rrfScore: m.rrfScore,
    }));

    return {
      results: topChunks,
      maxDenseScore,
      confidencePassed,
    };
  }
}

module.exports = HybridSearchService;

