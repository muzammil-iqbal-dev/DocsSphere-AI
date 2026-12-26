const crypto = require('crypto');
const { QdrantClient } = require('@qdrant/js-client-rest');
const Chunk = require('../models/Chunk');
const ragConfig = require('../config/ragConfig');
const {
  VectorStoreProvider,
  AtlasVectorStoreProvider,
  invalidateUserCache,
} = require('./vectorStoreProvider');

const COLLECTION = process.env.QDRANT_COLLECTION || 'docsphere_chunks';

// Qdrant ids must be uint/UUID -> deterministic UUID from chunk identity (idempotent upserts)
function pointId(docId, docVersion, chunkIndex) {
  const h = crypto
    .createHash('sha1')
    .update(`${docId}:${docVersion}:${chunkIndex}`)
    .digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

class QdrantVectorStoreProvider extends VectorStoreProvider {
  constructor(options = {}) {
    super();
    this.collection = options.collection || process.env.QDRANT_COLLECTION || COLLECTION;
    this.client = new QdrantClient({
      url: options.url || process.env.QDRANT_URL || 'http://localhost:6333',
      apiKey: (options.apiKey !== undefined ? options.apiKey : process.env.QDRANT_API_KEY) || undefined,
      checkCompatibility: false,
      timeout: options.timeout || 20000,
    });
    this._ready = null;
    this._atlas = new AtlasVectorStoreProvider();
  }

  async _ensureCollection() {
    if (this._ready) return this._ready;
    this._ready = (async () => {
      const { collections } = await this.client.getCollections();
      const exists = collections.some((c) => c.name === this.collection);
      if (!exists) {
        await this.client.createCollection(this.collection, {
          vectors: { size: ragConfig.embedding.dimension, distance: 'Cosine' },
        });
      } else {
        const current = await this.client.getCollection(this.collection);
        const configured = current?.config?.params?.vectors;
        const sizes = configured && typeof configured === 'object' && 'size' in configured
          ? [configured.size]
          : Object.values(configured || {}).map((vector) => vector?.size).filter(Number.isFinite);
        if (sizes.length && sizes.some((size) => size !== ragConfig.embedding.dimension)) {
          throw new Error(`Qdrant collection ${this.collection} uses vector dimension ${sizes.join(',')}; configured embeddings require ${ragConfig.embedding.dimension}. Reindex into a compatible collection.`);
        }
      }
      // Ensure indexes on both new and pre-existing collections.
      const indexes = [
        ...['userId', 'docId', 'category', 'embeddingModel', 'chunkKind', 'language', 'subjectArea', 'sourceQuality'].map((field_name) => ({ field_name, field_schema: 'keyword' })),
        ...['hidden', 'deleted'].map((field_name) => ({ field_name, field_schema: 'bool' })),
        { field_name: 'docVersion', field_schema: 'integer' },
        { field_name: 'embeddingDim', field_schema: 'integer' },
      ];
      for (const index of indexes) {
        try {
          await this.client.createPayloadIndex(this.collection, index);
        } catch (error) {
          const message = error.message || '';
          if (!/already exists|field already indexed/i.test(message) && error.status !== 409 && error.statusCode !== 409) throw error;
        }
      }
    })().catch((e) => {
      this._ready = null;
      throw e;
    });
    return this._ready;
  }

  _buildPoints(chunks) {
    const expectedDim = ragConfig.embedding.dimension;
    const invalid = (chunks || []).filter((c) =>
      !Array.isArray(c.embedding) || c.embedding.length !== expectedDim || !c.embedding.every(Number.isFinite)
    );
    for (const c of invalid) {
      console.error(`[Qdrant] Invalid embedding docId=${c.docId} chunkIndex=${c.chunkIndex} expected=${expectedDim} actual=${Array.isArray(c.embedding) ? c.embedding.length : 'missing'}`);
    }
    if (invalid.length > 0) {
      throw new Error(`Refusing Qdrant upsert: ${invalid.length} chunk(s) have invalid embeddings`);
    }
    return chunks.map((c) => ({
      id: pointId(c.docId, c.docVersion || 1, c.chunkIndex),
      vector: c.embedding,
      payload: {
        mongoId: c._id ? String(c._id) : undefined,
        userId: String(c.userId),
        docId: String(c.docId),
        docVersion: c.docVersion || 1,
        chunkIndex: c.chunkIndex,
        pageNo: c.pageNo || 1,
        pageNumber: c.pageNumber || c.pageNo || 1,
        sectionTitle: c.sectionTitle || '',
        sourceQuality: c.sourceQuality || 'text_clean',
        hidden: !!c.hidden,
        deleted: !!c.deleted,
        docName: c.docName,
        category: c.category,
        docType: c.docType,
        textOriginal: c.textOriginal,
        ocrConfidence: c.ocrConfidence,
        embeddingModel: c.embeddingModel || ragConfig.embedding.model,
        embeddingDim: c.embeddingDim || ragConfig.embedding.dimension,
        language: c.language || 'en',
        subjectArea: c.subjectArea || '',
        chunkKind: c.chunkKind || 'content',
      },
    }));
  }

  /**
   * Upserts vectors directly to Qdrant without writing back to MongoDB (used by migration script).
   */
  async upsertPointsOnly(chunks) {
    if (!chunks || !chunks.length) return 0;
    await this._ensureCollection();
    const points = this._buildPoints(chunks);
    for (let i = 0; i < points.length; i += 50) {
      await this.client.upsert(this.collection, {
        wait: true,
        points: points.slice(i, i + 50),
      });
    }
    return points.length;
  }

  // Mongo remains the source of truth for text; Qdrant holds vectors + filter payload.
  async upsertChunks(chunks) {
    if (!chunks || !chunks.length) return [];
    await this._ensureCollection();
    // Make the replacement vectors durable before Mongo removes the previous
    // chunk version. A Qdrant failure must leave the prior Mongo index intact.
    const upserted = await this.upsertPointsOnly(chunks);
    await this._atlas.upsertChunks(chunks);
    await this.cleanupObsoleteVersions(chunks);
    return upserted;
  }

  async searchDense(queryVector, filter = {}, topK = 10) {
    await this._ensureCollection();
    const must = [
      { key: 'userId', match: { value: String(filter.userId) } },
      { key: 'hidden', match: { value: filter.hidden ?? false } },
      { key: 'deleted', match: { value: filter.deleted ?? false } },
    ];
    if (filter.category) {
      must.push({ key: 'category', match: { value: filter.category } });
    }
    if (filter.docVersion !== undefined) {
      must.push({ key: 'docVersion', match: { value: filter.docVersion } });
    }
    if (filter.embeddingModel) must.push({ key: 'embeddingModel', match: { value: filter.embeddingModel } });
    if (filter.embeddingDim) must.push({ key: 'embeddingDim', match: { value: filter.embeddingDim } });
    if (filter.chunkKind) must.push({ key: 'chunkKind', match: { value: filter.chunkKind } });

    const mustNot = [{ key: 'sourceQuality', match: { value: 'ocr_low_quality' } }];

    // @qdrant/js-client-rest v1.20+ uses .query() which returns { points: ScoredPoint[] }
    const res = await this.client.query(this.collection, {
      query: queryVector,
      limit: topK,
      filter: { must, must_not: mustNot },
      with_payload: true,
    });
    const hits = Array.isArray(res) ? res : (res && Array.isArray(res.points) ? res.points : []);

    return hits.map((h) => {
      const payload = h.payload || {};
      return {
        chunk: {
          _id: payload.mongoId || h.id,
          ...payload,
          pageNo: payload.pageNumber || payload.pageNo || 1,
          pageNumber: payload.pageNumber || payload.pageNo || 1,
        },
        score: Math.round((h.score || 0) * 10000) / 10000,
      };
    });
  }

  async deleteDocumentChunks(docId, userId) {
    await this._ensureCollection();
    await this.client.delete(this.collection, {
      wait: true,
      filter: {
        must: [
          { key: 'docId', match: { value: String(docId) } },
          { key: 'userId', match: { value: String(userId) } },
        ],
      },
    });
    if (userId) invalidateUserCache(userId);
    return Chunk.deleteMany({ docId, userId });
  }

  async setDocumentFlags(docId, userId, flags) {
    await this._ensureCollection();
    await this.client.setPayload(this.collection, {
      wait: true,
      payload: flags,
      filter: {
        must: [
          { key: 'docId', match: { value: String(docId) } },
          { key: 'userId', match: { value: String(userId) } },
        ],
      },
    });
  }

  async ping() {
    await this.client.getCollections();
    return true;
  }

  async cleanupObsoleteVersions(chunks) {
    const docVersions = new Map();
    for (const c of chunks || []) {
      docVersions.set(`${String(c.userId)}:${String(c.docId)}`, {
        userId: String(c.userId),
        docId: String(c.docId),
        docVersion: Number(c.docVersion || 1),
      });
    }
    for (const { userId, docId, docVersion } of docVersions.values()) {
      await this.client.delete(this.collection, {
        wait: true,
        filter: {
          must: [
            { key: 'userId', match: { value: userId } },
            { key: 'docId', match: { value: docId } },
            { key: 'docVersion', range: { lt: docVersion } },
          ],
        },
      });
    }
  }
}

module.exports = { QdrantVectorStoreProvider, pointId };
