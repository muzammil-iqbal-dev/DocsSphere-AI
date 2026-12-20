// Migrate existing MongoDB Chunk documents & embeddings into Qdrant in batches of 200.
// Usage: cd backend && node scripts/migrateToQdrant.js
require('dotenv').config();
const mongoose = require('mongoose');
const connectDB = require('../src/config/db');
const Chunk = require('../src/models/Chunk');
const ragConfig = require('../src/config/ragConfig');
const { getEmbeddingProvider } = require('../src/providers/embeddingProvider');
const { QdrantVectorStoreProvider } = require('../src/providers/qdrantVectorStore');
const ChunkingService = require('../src/services/chunkingService');
const crypto = require('crypto');

const BATCH_SIZE = 200;

async function migrate() {
  await connectDB();

  const embeddingProvider = getEmbeddingProvider();
  const modelInfo = embeddingProvider.getModelInfo();
  const expectedDim = modelInfo.dimension;
  const qdrant = new QdrantVectorStoreProvider({ timeout: 60000 });
  await qdrant.ping();
  await qdrant._ensureCollection();

  const total = await Chunk.countDocuments({});
  console.log(`[MigrateToQdrant] Found ${total} chunk(s) in MongoDB (target dim: ${expectedDim}).`);

  let processed = 0;
  let migrated = 0;
  let reembedded = 0;

  while (processed < total) {
    const batch = await Chunk.find({})
      .sort({ _id: 1 })
      .skip(processed)
      .limit(BATCH_SIZE)
      .lean();

    if (!batch.length) break;

    // Re-embed legacy chunks whose vector dimension does not match ragConfig.embedding.dimension
    const mismatched = batch.filter((c) => {
      const actualHash = crypto.createHash('sha256').update(String(c.textNormalized || c.textOriginal || '').trim()).digest('hex');
      return !Array.isArray(c.embedding) || c.embedding.length !== expectedDim || !c.embedding.every(Number.isFinite) || c.embeddingModel !== modelInfo.model || c.embeddingDim !== expectedDim || c.contentHash !== actualHash;
    });
    if (mismatched.length > 0) {
      console.log(`[MigrateToQdrant] Re-embedding ${mismatched.length} legacy chunk(s) to ${expectedDim}-D...`);
      const Document = require('../src/models/Document');
      const docIds = Array.from(new Set(mismatched.map((chunk) => String(chunk.docId))));
      const docs = await Document.find({ _id: { $in: docIds } }).select('_id summary topics concepts subjectArea').lean();
      const docById = new Map(docs.map((doc) => [String(doc._id), doc]));
      const CONCURRENCY = 10;
      const mongoOps = [];
      for (let i = 0; i < mismatched.length; i += CONCURRENCY) {
        const slice = mismatched.slice(i, i + CONCURRENCY);
        await Promise.all(
          slice.map(async (ch) => {
            const doc = docById.get(String(ch.docId)) || {};
            ch.embedding = await embeddingProvider.embedDocument(ChunkingService.buildEmbeddingText(ch, doc));
            ch.embeddingDim = ch.embedding.length;
            ch.embeddingModel = modelInfo.model;
            ch.contentHash = crypto.createHash('sha256').update(String(ch.textNormalized || ch.textOriginal || '').trim()).digest('hex');
            mongoOps.push({
              updateOne: {
                filter: { _id: ch._id },
                update: { $set: { embedding: ch.embedding, embeddingDim: ch.embeddingDim, embeddingModel: ch.embeddingModel, contentHash: ch.contentHash } },
              },
            });
          })
        );
      }
      if (mongoOps.length > 0) {
        await Chunk.bulkWrite(mongoOps);
      }
      reembedded += mismatched.length;
    }

    // Check if content/hash has changed for existing chunks, and re-embed if necessary
    const existingHashes = await qdrant.getHashes(batch.map((b) => b._id));
    const toReembed = batch.filter((b, i) => existingHashes[i] !== batch[i].hash);

    if (toReembed.length > 0) {
      console.log(`[MigrateToQdrant] Re-embedding ${toReembed.length} chunk(s) due to content/hash change...`);
      const CONCURRENCY = 10;
      const mongoOps = [];
      for (let i = 0; i < toReembed.length; i += CONCURRENCY) {
        const slice = toReembed.slice(i, i + CONCURRENCY);
        await Promise.all(
          slice.map(async (ch) => {
            ch.embedding = await embeddingProvider.embedDocument(ChunkingService.buildEmbeddingText(ch));
            ch.embeddingDim = ch.embedding.length;
            ch.embeddingModel = modelInfo.model;
            ch.contentHash = crypto.createHash('sha256').update(String(ch.textNormalized || ch.textOriginal || '').trim()).digest('hex');
            mongoOps.push({
              updateOne: {
                filter: { _id: ch._id },
                update: { $set: { embedding: ch.embedding, embeddingDim: ch.embeddingDim, embeddingModel: ch.embeddingModel, contentHash: ch.contentHash } },
              },
            });
          })
        );
      }
      if (mongoOps.length > 0) {
        await Chunk.bulkWrite(mongoOps);
      }
      reembedded += toReembed.length;
    }

    const count = await qdrant.upsertPointsOnly(batch);
    migrated += count;
    processed += batch.length;
    console.log(`[MigrateToQdrant] Processed ${processed}/${total} chunks (upserted ${migrated} vectors)...`);
  }

  console.log(`[MigrateToQdrant] Complete. Upserted ${migrated} vectors into Qdrant (${reembedded} re-embedded to ${expectedDim}-D).`);
  await mongoose.disconnect();
}

migrate().catch(async (err) => {
  console.error('[MigrateToQdrant] Migration failed:', err.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
