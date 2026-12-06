// UC08, UC12, UC13: Search & AI Assistant Controller
const Document = require('../models/Document');
const Chunk = require('../models/Chunk');
const HybridSearchService = require('../services/hybridSearchService');
const RagService = require('../services/ragService');
const ChunkingService = require('../services/chunkingService');
const FactsService = require('../services/factsService');
const { getEmbeddingProvider } = require('../providers/embeddingProvider');
const { getVectorStoreProvider } = require('../providers/vectorStoreProvider');
const { extractStrictDocTypes, docMatchesStrictTypes } = require('../services/assistant/docTypeMatcher');

// @desc    UC12: Search documents in everyday language (Hybrid Dense + BM25 + Expiry/Type awareness)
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

    const strictTypes = extractStrictDocTypes(null, query);
    const isExpiryQuery = /\b(expir(e|ing|ed|y)|renew(al)?)\b/i.test(query);

    // Expiry-aware path: when searching for expiring/expired/renewal docs, check real MongoDB expiry dates
    if (isExpiryQuery) {
      const expDocs = await Document.find({
        userId: req.user.id,
        hidden: false,
        deleted: false,
        expiry: { $ne: null },
      })
        .sort({ expiry: 1 })
        .limit(20)
        .lean();

      const matchedExpDocs = expDocs.filter((d) => docMatchesStrictTypes(d, strictTypes));
      if (matchedExpDocs.length > 0 || strictTypes.length > 0) {
        const now = Date.now();
        const results = matchedExpDocs.slice(0, 10).map((d) => {
          const expDate = new Date(d.expiry);
          const dateStr = expDate.toISOString().split('T')[0];
          const daysLeft = Math.ceil((expDate.getTime() - now) / (1000 * 60 * 60 * 24));
          const stateLabel =
            daysLeft < 0
              ? `Expired on ${dateStr}`
              : daysLeft <= 30
                ? `Expiring soon (${daysLeft}d left · ${dateStr})`
                : `Valid until ${dateStr}`;
          return {
            document: {
              _id: d._id,
              name: d.name,
              category: d.category,
              type: d.type,
              expiry: d.expiry,
            },
            score: daysLeft < 0 || daysLeft <= 30 ? 9.8 : 8.5,
            matchingSnippet: `${stateLabel} — ${d.summary || (d.text || '').slice(0, 120)}`,
          };
        });

        return res.status(200).json({
          success: true,
          count: results.length,
          query,
          results,
          message: results.length === 0 ? 'No matching documents with expiry dates found.' : undefined,
        });
      }
    }

    const searchResponse = await HybridSearchService.search(query, req.user.id, { limit: 15 });
    const topChunks = searchResponse.results;

    if (!topChunks || topChunks.length === 0) {
      return res.status(200).json({
        success: true,
        count: 0,
        results: [],
        message: 'No matching documents found.',
      });
    }

    // Group chunks by document while maintaining highest chunk score & strict docType isolation
    const docMap = new Map();
    for (const ch of topChunks) {
      const docIdStr = ch.docId.toString();
      if (docMap.has(docIdStr)) continue;

      if (
        strictTypes.length > 0 &&
        !docMatchesStrictTypes(
          { docName: ch.docName, docType: ch.docType, chunkText: ch.textOriginal },
          strictTypes
        )
      ) {
        continue;
      }

      const rawScore = ch.denseScore && ch.denseScore > 0 ? ch.denseScore : Math.min(0.95, (ch.rrfScore || 0.015) * 25);
      docMap.set(docIdStr, {
        document: {
          _id: ch.docId,
          name: ch.docName,
          category: ch.category,
          type: ch.docType,
        },
        score: Math.round(rawScore * 100) / 10,
        matchingSnippet: ch.textOriginal ? ch.textOriginal.slice(0, 160) : '',
      });
    }

    const results = Array.from(docMap.values()).slice(0, 10);

    return res.status(200).json({
      success: true,
      count: results.length,
      query,
      results,
      message: results.length === 0 ? 'No matching documents found.' : undefined,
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
      ch.embedding = await embeddingProvider.embedDocument(ChunkingService.buildEmbeddingText(ch));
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


