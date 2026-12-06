const Document = require('../models/Document');
const ChunkingService = require('./chunkingService');
const FactsService = require('./factsService');
const { generateDocumentMetadata } = require('./semanticMetadataService');
const { getEmbeddingProvider } = require('../providers/embeddingProvider');
const { getVectorStoreProvider } = require('../providers/vectorStoreProvider');
const bm25Index = require('./bm25Index');

async function indexDocumentUnsafe(doc, options = {}) {
  await Document.updateOne({ _id: doc._id }, { $set: { status: 'Processing' } });
  let metadata = null;
  try {
    metadata = await generateDocumentMetadata(doc);
    await Document.updateOne({ _id: doc._id }, {
      $set: {
        summary: metadata.summary || doc.summary || '',
        topics: metadata.topics,
        entities: metadata.entities,
        keyTerms: metadata.keyTerms,
        concepts: metadata.concepts,
        subjectArea: metadata.subjectArea,
        semanticStatus: 'Ready',
      },
    });
    doc.summary = metadata.summary || doc.summary || '';
    doc.topics = metadata.topics;
    doc.entities = metadata.entities;
    doc.keyTerms = metadata.keyTerms;
    doc.concepts = metadata.concepts;
    doc.subjectArea = metadata.subjectArea;
  } catch (error) {
    console.warn(`[SemanticMetadata] enrichment skipped for doc ${doc._id}: ${error.message}`);
    doc.topics = [];
    doc.entities = [];
    doc.keyTerms = [];
    doc.concepts = [];
    doc.subjectArea = '';
    await Document.updateOne({ _id: doc._id }, { $set: { topics: [], entities: [], keyTerms: [], concepts: [], subjectArea: '', semanticStatus: 'Failed' } });
  }

  const provider = getVectorStoreProvider();
  await provider.deleteDocumentChunks(doc._id, doc.userId);

  const pages = Array.isArray(doc.pages) && doc.pages.length
    ? doc.pages.map((page) => ({ pageNo: page.index || 1, text: page.text || '' }))
    : null;
  const chunks = ChunkingService.createChunks(doc, pages);

  for (const chunk of chunks) {
    chunk.subjectArea = doc.subjectArea || '';
    chunk.topics = doc.topics || [];
    chunk.chunkKind = 'content';
  }

  if (metadata) {
    const text = [
      `Subject: ${metadata.subjectArea || ''}`,
      `Summary: ${metadata.summary || ''}`,
      `Topics: ${(metadata.topics || []).join(', ')}`,
      `Entities: ${(metadata.entities || []).join(', ')}`,
      `Key terms: ${(metadata.keyTerms || []).join(', ')}`,
      `Concepts: ${(metadata.concepts || []).join(', ')}`,
    ].filter((line) => !line.endsWith(': ')).join('\n');

    chunks.push({
      userId: doc.userId,
      docId: doc._id,
      docVersion: doc.docVersion || 1,
      docName: doc.name,
      docType: doc.type || 'Document',
      category: doc.category || 'Other',
      hidden: doc.hidden || false,
      deleted: doc.deleted || false,
      chunkIndex: chunks.length,
      pageNo: 1,
      charStart: 0,
      charEnd: text.length,
      textOriginal: text,
      textNormalized: ChunkingService.normalizeText(text),
      contextHeader: '',
      language: ChunkingService.detectLanguage(text),
      ocrConfidence: doc.ocrConfidence || 100,
      keywords: [],
      subjectArea: metadata.subjectArea,
      topics: metadata.topics,
      chunkKind: 'enrichment',
      embedding: [],
    });
  }

  const embeddingProvider = getEmbeddingProvider();
  const modelInfo = embeddingProvider.getModelInfo();
  for (const chunk of chunks) {
    chunk.embedding = await embeddingProvider.embedDocument(ChunkingService.buildEmbeddingText(chunk, doc));
    chunk.embeddingModel = modelInfo.model;
    chunk.embeddingDim = modelInfo.dimension;
  }

  await provider.upsertChunks(chunks);
  await FactsService.syncDocumentFacts(doc, chunks.filter((chunk) => chunk.chunkKind !== 'enrichment'), 'ocr');
  bm25Index.invalidate(doc.userId);

  await Document.updateOne({ _id: doc._id }, {
    $set: {
      status: 'Ready',
      indexVersion: (doc.indexVersion || 0) + 1,
      embeddingModel: modelInfo.model,
      embeddingDimension: modelInfo.dimension,
    },
  });

  return { chunks, metadata, modelInfo };
}

async function indexDocument(doc, options = {}) {
  try {
    return await indexDocumentUnsafe(doc, options);
  } catch (error) {
    await Document.updateOne({ _id: doc._id }, { $set: { status: 'Pending Index' } }).catch(() => {});
    throw error;
  }
}

module.exports = { indexDocument };
