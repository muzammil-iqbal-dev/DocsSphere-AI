// Hybrid Retrieval Service (Dense Vector + BM25 + Reciprocal Rank Fusion)
const mongoose = require('mongoose');
const Chunk = require('../models/Chunk');
const ragConfig = require('../config/ragConfig');
const { getEmbeddingProvider } = require('../providers/embeddingProvider');
const { getVectorStoreProvider } = require('../providers/vectorStoreProvider');
const ChunkingService = require('./chunkingService');
const bm25Index = require('./bm25Index');

class HybridSearchService {
  /**
   * Reciprocal Rank Fusion (RRF) algorithm to merge dense and keyword search rankings
   * @param {Array<Array<{id: string, item: object, rank: number}>>} rankedLists
   * @param {number} k Smoothing constant (default 60)
   * @returns {Array<{item: object, rrfScore: number}>}
   */
  static reciprocalRankFusion(rankedLists, k = 60) {
    const scores = new Map();
    const items = new Map();

    for (const list of rankedLists) {
      list.forEach((entry, rank) => {
        const id = entry.id.toString();
        const prev = items.get(id);
        if (!prev) {
          items.set(id, entry.item);
        } else if ((entry.item.denseScore || 0) > (prev.denseScore || 0)) {
          items.set(id, { ...prev, ...entry.item });
        } else {
          items.set(id, { ...entry.item, ...prev });
        }
        const currentScore = scores.get(id) || 0;
        scores.set(id, currentScore + 1 / (k + rank + 1));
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
    console.log('[BM25] start...');
    const normQ = ChunkingService.normalizeText(query).toLowerCase();
    const tokens = normQ.match(/[\p{L}\p{N}]+/gu) || [];
    if (tokens.length === 0) return [];

    const uid = filter.userId && mongoose.Types.ObjectId.isValid(filter.userId)
      ? new mongoose.Types.ObjectId(filter.userId)
      : filter.userId;

    const mongoFilter = {
      userId: uid,
      hidden: filter.hidden !== undefined ? filter.hidden : false,
      deleted: filter.deleted !== undefined ? filter.deleted : false,
    };

    // Keyword & regex token matching
    const orConditions = [
      { textNormalized: { $regex: normQ.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' } },
      { docName: { $regex: normQ.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' } },
      { keywords: { $in: tokens } },
    ];

    const results = await Chunk.find({
      ...mongoFilter,
      $or: orConditions,
    })
      .select('-embedding')
      .limit(limit)
      .maxTimeMS(6000)
      .lean();

    return results;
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

    // 1. Generate query embedding vector
    const queryVector = await embeddingProvider.embedQuery(query);

    const filter = {
      userId,
      hidden: false,
      deleted: false,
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
    const seenBM25Docs = new Set();
    const bm25Deduped = bm25Candidates.filter((c) => {
      const did = c.docId ? c.docId.toString() : (c._id ? c._id.toString() : '');
      if (seenBM25Docs.has(did)) return false;
      seenBM25Docs.add(did);
      return true;
    });

    const denseRanked = denseCandidates.map((d, idx) => ({
      id: d.chunk._id,
      item: { ...d.chunk, denseScore: d.score },
      rank: idx,
    }));

    const bm25Ranked = bm25Deduped.map((c, idx) => ({
      id: c._id,
      item: { ...c, denseScore: 0 },
      rank: idx,
    }));

    // 4. Merge via RRF
    const merged = this.reciprocalRankFusion([denseRanked, bm25Ranked], ragConfig.retrieval.rrfK);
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

