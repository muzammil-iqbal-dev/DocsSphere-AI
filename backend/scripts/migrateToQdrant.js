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

const BATCH_SIZE = 200;

async function migrate() {
  await connectDB();

  const expectedDim = ragConfig.embedding.dimension;
  const embeddingProvider = getEmbeddingProvider();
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
    const mismatched = batch.filter(
      (c) => !Array.isArray(c.embedding) || c.embedding.length !== expectedDim || !c.embedding.every(Number.isFinite)
    );
    if (mismatched.length > 0) {
      console.log(`[MigrateToQdrant] Re-embedding ${mismatched.length} legacy chunk(s) to ${expectedDim}-D...`);
      const CONCURRENCY = 10;
      const mongoOps = [];
      for (let i = 0; i < mismatched.length; i += CONCURRENCY) {
        const slice = mismatched.slice(i, i + CONCURRENCY);
        await Promise.all(
          slice.map(async (ch) => {
            ch.embedding = await embeddingProvider.embedDocument(ChunkingService.buildEmbeddingText(ch));
            ch.embeddingDim = ch.embedding.length;
            mongoOps.push({
              updateOne: {
                filter: { _id: ch._id },
                update: { $set: { embedding: ch.embedding, embeddingDim: ch.embeddingDim } },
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
