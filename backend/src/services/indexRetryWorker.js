const ChunkingService = require('./chunkingService');
const FactsService = require('./factsService');
const { getEmbeddingProvider } = require('../providers/embeddingProvider');
const { getVectorStoreProvider } = require('../providers/vectorStoreProvider');
const bm25Index = require('./bm25Index');

async function reindexDocumentForRetry(doc) {
  if (!doc.text || !doc.text.trim()) throw new Error('Cannot index document with empty text');

  const provider = getVectorStoreProvider();
  await provider.deleteDocumentChunks(doc._id, doc.userId);

  const pages = (doc.pages || []).map((page) => ({ pageNo: page.index, text: page.text || '' }));
  const chunks = ChunkingService.createChunks(doc, pages);

  const embeddingProvider = getEmbeddingProvider();
  for (const chunk of chunks) {
    chunk.embedding = await embeddingProvider.embedDocument(ChunkingService.buildEmbeddingText(chunk));
    chunk.embeddingModel = embeddingProvider.getModelInfo().model;
  }

  await provider.upsertChunks(chunks);
  await FactsService.syncDocumentFacts(doc, chunks, 'retry');
  bm25Index.invalidate(doc.userId);
  await doc.constructor.updateOne({ _id: doc._id }, { $set: { status: 'Ready', indexVersion: (doc.indexVersion || 0) + 1 } });
}

module.exports = { reindexDocumentForRetry };
