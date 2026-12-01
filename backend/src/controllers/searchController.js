// UC08, UC12, UC13: Search & AI Assistant Controller
const Document = require('../models/Document');
const Chunk = require('../models/Chunk');
const HybridSearchService = require('../services/hybridSearchService');
const RagService = require('../services/ragService');
const ChunkingService = require('../services/chunkingService');
const FactsService = require('../services/factsService');
const { getEmbeddingProvider } = require('../providers/embeddingProvider');
const { getVectorStoreProvider } = require('../providers/vectorStoreProvider');

// @desc    UC12: Search documents in everyday language (Hybrid Dense + BM25)
// @route   POST /api/search
// @access  Private (Owner)
exports.searchDocuments = async (req, res) => {
  try {
    const { query } = req.body;

    if (!query || query.trim().length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Search query cannot be empty. Please enter a search term.',
      });
    }

    const searchResponse = await HybridSearchService.search(query, req.user.id, { limit: 10 });
    const topChunks = searchResponse.results;

    if (!topChunks || topChunks.length === 0) {
      return res.status(200).json({
        success: true,
        count: 0,
        results: [],
        message: 'No matching documents found.',
      });
    }

    // Group chunks by document while maintaining highest chunk score
    const docMap = new Map();
    for (const ch of topChunks) {
      const docIdStr = ch.docId.toString();
      if (!docMap.has(docIdStr)) {
        docMap.set(docIdStr, {
          document: {
            _id: ch.docId,
            name: ch.docName,
            category: ch.category,
            type: ch.docType,
          },
          score: Math.round((ch.denseScore || ch.rrfScore || 0.5) * 100) / 10,
          matchingSnippet: ch.textOriginal ? ch.textOriginal.slice(0, 160) : '',
        });
      }
    }

    const results = Array.from(docMap.values());

    return res.status(200).json({
      success: true,
      count: results.length,
      query,
      results,
    });
  } catch (error) {
    console.error('[Search Error]', error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Server error processing search query.',
    });
  }
};

// @desc    UC13: Ask AI Assistant grounded question with citations
// @route   POST /api/search/ask
// @access  Private (Owner)
exports.askAssistant = async (req, res) => {
  try {
    const { question } = req.body;

    if (!question || question.trim().length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Question cannot be empty. Please ask a question about your documents.',
      });
    }

    const aiResponse = await RagService.answerQuestion(question, req.user.id);

    return res.status(200).json({
      success: true,
      question,
      answer: aiResponse.answer,
      sourceDocument: aiResponse.sourceDocument,
      sources: aiResponse.sources,
      confidence: aiResponse.confidence,
      verified: aiResponse.verified,
    });
  } catch (error) {
    console.error('[Assistant Error]', error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Server error generating assistant response.',
    });
  }
};

// @desc    UC08: Manually re-index document text into chunks
// @route   POST /api/search/reindex/:id
// @access  Private (Owner)
exports.reindexDocument = async (req, res) => {
  try {
    const doc = await Document.findOne({
      _id: req.params.id,
      userId: req.user.id,
    });

    if (!doc) {
      return res.status(404).json({
        success: false,
        message: 'Document not found.',
      });
    }

    const embeddingProvider = getEmbeddingProvider();
    const vectorStoreProvider = getVectorStoreProvider();

    // 1. Purge old chunks
    await vectorStoreProvider.deleteDocumentChunks(doc._id, req.user.id);

    // 2. Create chunks
    const chunks = ChunkingService.createChunks(doc);
    for (const ch of chunks) {
      ch.embedding = await embeddingProvider.embedQuery(ch.textOriginal);
    }

    // 3. Upsert into Chunk collection
    await vectorStoreProvider.upsertChunks(chunks);

    // 4. Sync structured facts
    await FactsService.syncDocumentFacts(doc, chunks, 'ocr');

    doc.status = 'Ready';
    await doc.save();

    return res.status(200).json({
      success: true,
      message: 'Document re-indexed successfully.',
      chunkCount: chunks.length,
      document: doc,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || 'Server error re-indexing document.',
    });
  }
};


