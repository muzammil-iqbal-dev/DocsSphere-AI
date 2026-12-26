const Document = require('../models/Document');
const mongoose = require('mongoose');
const ChunkingService = require('./chunkingService');
const ClassifierService = require('./classifierService');
const traceService = require('./traceService');
const FactsService = require('./factsService');
const { generateDocumentMetadata } = require('./semanticMetadataService');
const { getEmbeddingProvider } = require('../providers/embeddingProvider');
const { getVectorStoreProvider } = require('../providers/vectorStoreProvider');
const bm25Index = require('./bm25Index');
const crypto = require('crypto');

const VALID_CATEGORIES = new Set([
  'Academic',
  'Research',
  'Identity',
  'Finance',
  'Legal',
  'Licence',
  'Career',
  'Presentations',
  'Other',
  'uncategorized',
]);

async function indexDocumentUnsafe(doc, options = {}) {
  const text = String(doc.text || '').trim();
  if (!text) {
    await Document.updateOne({ _id: doc._id }, { $set: { status: 'Needs Review', semanticStatus: 'Failed' } });
    throw new Error('Cannot index document because extracted text is empty.');
  }

  await Document.updateOne({ _id: doc._id }, { $set: { status: 'Processing', semanticStatus: 'Processing' } });
  const contentHash = crypto.createHash('sha256').update(ChunkingService.normalizeText(text)).digest('hex');
  const onStage = typeof options.onStage === 'function' ? options.onStage : async () => { };
  let metadata = null;

  if (doc.contentHash === contentHash && doc.semanticStatus === 'Ready' && doc.summary) {
    metadata = {
      summary: doc.summary,
      documentPurpose: doc.documentPurpose || '',
      documentLanguage: doc.documentLanguage || 'en',
      importantDates: doc.importantDates || [],
      topics: doc.topics || [],
      entities: doc.entities || [],
      keyTerms: doc.keyTerms || [],
      concepts: doc.concepts || [],
      subjectArea: doc.subjectArea || '',
      subcategory: doc.subcategory || '',
      secondaryCategories: doc.secondaryCategories || [],
      classificationConfidence: doc.classificationConfidence || 0,
      classificationEvidence: doc.classificationEvidence || [],
    };
  } else {
    await onStage('Understanding document');
    try {
      metadata = await generateDocumentMetadata(doc);
      const metadataUpdate = {
        summary: metadata.summary || doc.summary || '',
        documentPurpose: metadata.documentPurpose || '',
        documentLanguage: metadata.documentLanguage || ChunkingService.detectLanguage(text),
        importantDates: metadata.importantDates || [],
        topics: metadata.topics,
        entities: metadata.entities,
        keyTerms: metadata.keyTerms,
        concepts: metadata.concepts,
        subjectArea: metadata.subjectArea,
        subcategory: metadata.subcategory,
        secondaryCategories: metadata.secondaryCategories,
        classificationConfidence: metadata.classificationConfidence,
        classificationEvidence: metadata.classificationEvidence,
        semanticStatus: 'Ready',
        contentHash,
      };
      if (!doc.manuallyClassified && metadata.category && VALID_CATEGORIES.has(metadata.category)) {
        metadataUpdate.category = metadata.category;
        doc.category = metadata.category;
      }
      await Document.updateOne({ _id: doc._id }, { $set: metadataUpdate });
      Object.assign(doc, metadataUpdate);
    } catch (error) {
      console.warn('[SemanticMetadata] enrichment skipped.');
      await Document.updateOne({ _id: doc._id }, { $set: { semanticStatus: 'Failed', contentHash } });
    }
  }

  // Ensemble classification + confidence threshold + cache per docVersion.
  const currentDocVersion = doc.docVersion || 1;
  const classificationReusable = !doc.manuallyClassified
    && !!doc.category
    && Number(doc.classificationDocVersion || 0) === currentDocVersion;
  if (!doc.manuallyClassified && !classificationReusable) {
    const ensemble = ClassifierService.ensembleAnalyze({
      text: doc.text,
      originalName: doc.originalName || doc.name,
      name: doc.name,
      llmCategory: (metadata && metadata.category) || doc.category || '',
      llmConfidence: metadata && typeof metadata.classificationConfidence === 'number'
        ? metadata.classificationConfidence
        : (doc.classificationConfidence || 0),
      llmEvidence: (metadata && metadata.classificationEvidence) || doc.classificationEvidence || [],
    });
    const finalCategory = VALID_CATEGORIES.has(ensemble.category) ? ensemble.category : 'uncategorized';
    await Document.updateOne({ _id: doc._id }, {
      $set: {
        category: finalCategory,
        classificationConfidence: ensemble.confidence,
        classificationEvidence: ensemble.evidence,
        classificationDocVersion: currentDocVersion,
        classificationSource: ensemble.source,
      },
    });
    doc.category = finalCategory;
    doc.classificationConfidence = ensemble.confidence;
    doc.classificationEvidence = ensemble.evidence;
    doc.classificationDocVersion = currentDocVersion;
    traceService.addEvent('classification', {
      docId: String(doc._id),
      category: finalCategory,
      candidateCategory: ensemble.candidateCategory,
      confidence: ensemble.confidence,
      belowThreshold: ensemble.belowThreshold,
      evidence: ensemble.evidence,
      cached: false,
      docVersion: currentDocVersion,
    });
    console.log(`[Classification] docId=${doc._id} category=${finalCategory} confidence=${ensemble.confidence} belowThreshold=${ensemble.belowThreshold}`);
  } else if (classificationReusable) {
    traceService.addEvent('classification', {
      docId: String(doc._id),
      category: doc.category,
      cached: true,
      docVersion: currentDocVersion,
    });
  }

  const pages = Array.isArray(doc.pages) && doc.pages.length
    ? doc.pages.map((page) => ({
      pageNo: page.index || 1,
      title: page.title || '',
      text: page.text || '',
      ocrLowQuality: page.ocrLowQuality === true || (Array.isArray(page.flags) && page.flags.includes('ocr_low_quality')),
      sourceQuality: page.sourceQuality || (page.ocrLowQuality ? 'ocr_low_quality' : 'text_clean'),
      isOcr: page.isOcr === true,
      quality: page.quality || null,
    }))
    : null;
  const chunks = ChunkingService.createChunks(doc, pages);

  for (const chunk of chunks) {
    chunk.subjectArea = doc.subjectArea || '';
    chunk.topics = doc.topics || [];
    chunk.concepts = doc.concepts || [];
    chunk.chunkKind = 'content';
    chunk.contentHash = crypto.createHash('sha256').update(ChunkingService.normalizeText(chunk.textOriginal)).digest('hex');
  }

  // Dedicated Document-Level Semantic Representation for holistic meaning & long-term memory retrieval
  const docSummaryText = [
    `Title: ${doc.name || doc.originalName || 'Document'}`,
    `Original filename: ${doc.originalName || ''}`,
    `Type: ${doc.type || 'Document'} | Category: ${doc.category || 'Other'}`,
    metadata?.documentPurpose ? `Purpose: ${metadata.documentPurpose}` : '',
    `Subject: ${(metadata && metadata.subjectArea) || doc.subjectArea || ''}`,
    `Summary: ${(metadata && metadata.summary) || doc.summary || text.slice(0, 400)}`,
    `Topics: ${((metadata && metadata.topics) || doc.topics || []).join(', ')}`,
    `Entities: ${((metadata && metadata.entities) || doc.entities || []).join(', ')}`,
    `Key terms: ${((metadata && metadata.keyTerms) || doc.keyTerms || []).join(', ')}`,
    `Concepts: ${((metadata && metadata.concepts) || doc.concepts || []).join(', ')}`,
    metadata?.importantDates?.length ? `Important dates: ${metadata.importantDates.join(', ')}` : '',
  ].filter((line) => line && !line.endsWith(': ')).join('\n');

  if (docSummaryText) {
    chunks.push({
      _id: new mongoose.Types.ObjectId(),
      userId: doc.userId, docId: doc._id, docVersion: doc.docVersion || 1,
      docName: doc.name, docType: doc.type || 'Document', category: doc.category || 'Other',
      hidden: doc.hidden || false, deleted: doc.deleted || false, chunkIndex: chunks.length,
      pageNo: 1, pageNumber: 1, sectionTitle: doc.name || '', sourceQuality: 'text_clean',
      charStart: 0, charEnd: docSummaryText.length,
      textOriginal: docSummaryText, textNormalized: ChunkingService.normalizeText(docSummaryText),
      contextHeader: '', language: ChunkingService.detectLanguage(docSummaryText),
      ocrConfidence: typeof doc.ocrConfidence === 'number' ? doc.ocrConfidence : 50,
      keywords: [], subjectArea: (metadata && metadata.subjectArea) || doc.subjectArea || '',
      topics: (metadata && metadata.topics) || doc.topics || [],
      concepts: (metadata && metadata.concepts) || doc.concepts || [],
      chunkKind: 'document_summary',
      contentHash: crypto.createHash('sha256').update(ChunkingService.normalizeText(docSummaryText)).digest('hex'),
      embedding: [],
    });
  }

  if (!chunks.length) {
    throw new Error('Cannot index document because no usable text chunks were created.');
  }

  await onStage('Generating embeddings');
  const embeddingProvider = getEmbeddingProvider();
  const modelInfo = embeddingProvider.getModelInfo();
  const embeddingTexts = chunks.map((chunk) => ChunkingService.buildEmbeddingText(chunk, doc));
  const embeddings = await embeddingProvider.embedDocuments(embeddingTexts);
  if (embeddings.length !== chunks.length) throw new Error('Embedding batch returned an incomplete result.');
  for (let i = 0; i < chunks.length; i++) {
    chunks[i].embedding = embeddings[i];
    chunks[i].embeddingModel = modelInfo.model;
    chunks[i].embeddingDim = modelInfo.dimension;
  }

  await onStage('Indexing');
  const provider = getVectorStoreProvider();
  await provider.upsertChunks(chunks);
  await FactsService.syncDocumentFacts(
    doc,
    chunks.filter((chunk) => chunk.chunkKind !== 'enrichment' && chunk.chunkKind !== 'document_summary'),
    'ocr'
  );
  bm25Index.invalidate(doc.userId);

  await Document.updateOne({ _id: doc._id }, {
    $set: {
      status: 'Ready', indexVersion: (doc.indexVersion || 0) + 1,
      embeddingModel: modelInfo.model, embeddingDimension: modelInfo.dimension,
    },
  });

  return { chunks, metadata, modelInfo };
}

async function indexDocument(doc, options = {}) {
  try {
    return await indexDocumentUnsafe(doc, options);
  } catch (error) {
    await Document.updateOne({ _id: doc._id }, { $set: { status: 'Pending Index' } }).catch(() => { });
    throw error;
  }
}

module.exports = { indexDocument };
