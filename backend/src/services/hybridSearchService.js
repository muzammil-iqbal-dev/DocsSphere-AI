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
    const denseTimeoutMs = Number(options.denseTimeoutMs || process.env.RAG_DENSE_TIMEOUT_MS || 1800);

    const filter = {
      userId,
      hidden: false,
      deleted: false,
      embeddingModel: modelInfo.model,
      embeddingDim: modelInfo.dimension,
    };

    const withSoftTimeout = (promise, ms, label) => {
      let timer;
      return Promise.race([
        promise,
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
        }),
      ]).finally(() => clearTimeout(timer));
    };

    // 1. Run BM25 immediately in parallel with query embedding + dense vector search
    const bm25Promise = bm25Index.searchBM25(query, filter.userId, ragConfig.retrieval.topKBM25);
    const denseBranchPromise = (async () => {
      const queryVector = await withSoftTimeout(embeddingProvider.embedQuery(query), denseTimeoutMs, 'embedQuery');
      if (!Array.isArray(queryVector) || queryVector.length !== modelInfo.dimension || !queryVector.every(Number.isFinite)) {
        throw new Error(`Query embedding does not match active model ${modelInfo.model} (${modelInfo.dimension} dimensions)`);
      }
      return Promise.all([
        withSoftTimeout(vectorStoreProvider.searchDense(queryVector, filter, ragConfig.retrieval.topKDense), denseTimeoutMs, 'searchDense'),
        withSoftTimeout(vectorStoreProvider.searchDense(queryVector, { ...filter, chunkKind: 'document_summary' }, 10), denseTimeoutMs, 'searchDenseSummary').catch(() => []),
      ]);
    })();

    let denseCandidates = [];
    let docLevelCandidates = [];
    let bm25Candidates = [];
    let denseError = null;
    let bm25Error = null;

    const [denseSettled, bm25Settled] = await Promise.allSettled([denseBranchPromise, bm25Promise]);
    if (denseSettled.status === 'fulfilled') {
      [denseCandidates, docLevelCandidates] = denseSettled.value;
    } else {
      denseError = denseSettled.reason;
    }
    if (bm25Settled.status === 'fulfilled') {
      bm25Candidates = bm25Settled.value;
    } else {
      bm25Error = bm25Settled.reason;
    }

    if (denseError && bm25Error) {
      throw new Error(`Dense and BM25 retrieval failed: ${denseError.message}; ${bm25Error.message}`);
    }

    if (denseError || bm25Error) {
      console.warn('[HybridSearch] retrieval partial failure:', {
        denseError: denseError?.message,
        bm25Error: bm25Error?.message,
      });
    }

    const maxDenseScore = Math.max(
      denseCandidates.length > 0 ? denseCandidates[0].score : 0,
      docLevelCandidates.length > 0 ? docLevelCandidates[0].score : 0
    );
    const confidenceThreshold = ragConfig.retrieval.confidenceGateThreshold;
    const confidencePassed = maxDenseScore >= confidenceThreshold || (!!denseError && bm25Candidates.length > 0);

    // 3. Format rank lists for Reciprocal Rank Fusion
    const denseRanked = denseCandidates.map((d, idx) => ({
      id: d.chunk._id,
      item: { ...d.chunk, denseScore: d.score, pageNo: d.chunk.pageNumber || d.chunk.pageNo || 1, pageNumber: d.chunk.pageNumber || d.chunk.pageNo || 1 },
      rank: idx,
    }));

    const docLevelRanked = docLevelCandidates.map((d, idx) => ({
      id: d.chunk._id,
      item: { ...d.chunk, denseScore: d.score, pageNo: d.chunk.pageNumber || d.chunk.pageNo || 1, pageNumber: d.chunk.pageNumber || d.chunk.pageNo || 1 },
      rank: idx,
    }));

    const bm25Ranked = bm25Candidates.map((c, idx) => ({
      id: c._id,
      item: { ...c, denseScore: 0, bm25Score: c.bm25Score || 0, pageNo: c.pageNumber || c.pageNo || 1, pageNumber: c.pageNumber || c.pageNo || 1 },
      rank: idx,
    }));

    // 4. Intent-aware adaptive RRF weights (no global dense-heavy bias)
    denseRanked._weightIndex = 0;
    docLevelRanked._weightIndex = 1;
    bm25Ranked._weightIndex = 2;
    const exactIdentifierOrName = /[\p{N}]/u.test(query) || /\b[A-Z]{2,}\b/.test(query) || /["“”]/u.test(query) || options.intent === 'find_documents';
    const denseWeight = Number(process.env.RAG_RRF_DENSE_WEIGHT) || 1.5;
    const bm25Weight = Number(process.env.RAG_RRF_BM25_WEIGHT) || 0.7;
    const weights = exactIdentifierOrName
      ? [1.1, 0.8, 1.35]
      : [denseWeight, Math.max(0.7, denseWeight * 0.55), bm25Weight];
    const rankedSets = [];
    if (denseRanked.length > 0) rankedSets.push(denseRanked);
    if (docLevelRanked.length > 0) rankedSets.push(docLevelRanked);
    if (bm25Ranked.length > 0) rankedSets.push(bm25Ranked);
    const merged = this.reciprocalRankFusion(rankedSets, ragConfig.retrieval.rrfK, weights);
    const topChunks = merged.slice(0, options.limit || ragConfig.retrieval.topKFinal).map((m) => ({
      ...m.item,
      rrfScore: m.rrfScore,
    }));

    return {
      results: topChunks,
      maxDenseScore,
      confidencePassed,
      degradedDense: !!denseError,
    };
  }
}

module.exports = HybridSearchService;

