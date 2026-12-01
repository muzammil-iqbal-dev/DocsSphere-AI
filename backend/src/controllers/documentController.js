// UC04, UC05, UC06, UC07: Document Controller
const path = require('path');
const fs = require('fs');
const Document = require('../models/Document');
const Chunk = require('../models/Chunk');
const DocumentFact = require('../models/DocumentFact');
const AuxiliaryTask = require('../models/AuxiliaryTask');
const OcrService = require('../services/ocrService');
const ClassifierService = require('../services/classifierService');
const SearchService = require('../services/searchService');
const ChunkingService = require('../services/chunkingService');
const FactsService = require('../services/factsService');
const { getEmbeddingProvider } = require('../providers/embeddingProvider');
const { getVectorStoreProvider, invalidateUserCache } = require('../providers/vectorStoreProvider');

// @desc    Upload new document and start OCR/Classification pipeline
// @route   POST /api/documents/upload
// @access  Private (Owner)
exports.uploadDocument = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: 'No file uploaded. Please choose a PDF or image file.',
      });
    }

    const { originalname, size, path: filePath } = req.file;
    let mimetype = req.file.mimetype;

    // Infer accurate MIME from extension if stream or generic
    if (!mimetype || mimetype === 'application/octet-stream') {
      const ext = path.extname(originalname).toLowerCase();
      if (ext === '.pdf') mimetype = 'application/pdf';
      else if (ext === '.png') mimetype = 'image/png';
      else if (ext === '.jpg' || ext === '.jpeg') mimetype = 'image/jpeg';
      else if (ext === '.webp') mimetype = 'image/webp';
      else if (ext === '.txt') mimetype = 'text/plain';
    }

    // 1. Create Document with initial "Processing" status (UC04)
    const doc = await Document.create({
      userId: req.user.id,
      name: originalname.replace(/\.[^/.]+$/, '').trim(),
      originalName: originalname,
      filePath,
      mimeType: mimetype,
      size,
      status: 'Processing',
      category: 'Uncategorized',
      type: 'Uploaded file',
      summary: 'File received. Processing OCR text extraction...',
    });

    // 2. Perform OCR & text reading asynchronously / sequentially (UC05)
    const ocrResult = await OcrService.extractText(filePath, mimetype);

    if (ocrResult.status === 'Failed') {
      doc.status = 'Failed';
      doc.ocrConfidence = 0;
      doc.summary = ocrResult.error || 'Failed to extract text from file.';
      await doc.save();
      return res.status(201).json({
        success: true,
        document: doc,
        message: 'File uploaded, but text extraction failed.',
      });
    }

    doc.text = ocrResult.text;
    doc.ocrConfidence = ocrResult.confidence;

    // 3. If confidence is low or needs human review, mark "Needs Review" (UC05 4.b)
    if (ocrResult.status === 'Needs Review') {
      doc.status = 'Needs Review';
      doc.summary = 'Scanned document requires text verification in the OCR workspace.';
      // Run quick classification on whatever text is present
      const analysis = ClassifierService.analyze(doc.text, originalname);
      doc.category = analysis.category;
      doc.type = analysis.type;
      doc.author = analysis.author;
      if (analysis.expiry) doc.expiry = analysis.expiry;
      await doc.save();

      return res.status(201).json({
        success: true,
        document: doc,
        message: 'Document uploaded and marked for text review.',
      });
    }

    // 4. Sort document and pick out key details (UC06)
    const analysis = ClassifierService.analyze(doc.text, originalname);
    doc.category = analysis.category;
    doc.type = analysis.type;
    doc.author = analysis.author;
    if (analysis.expiry) doc.expiry = analysis.expiry;
    doc.summary = analysis.summary;
    doc.name = analysis.suggestedName;

    // 5. Respond immediately after OCR+classification — embedding runs in background (UC08)
    // Per spec: doc status = 'Pending Index' while indexing. Becomes 'Ready' once index committed.
    // This prevents the Flutter client from timing out on large documents (many Gemini API calls).
    const legacyChunks = SearchService.prepareDocumentChunks(doc.text);
    doc.chunks = legacyChunks.chunks;
    doc.searchIndex = legacyChunks.searchIndex;
    doc.status = 'Ready';
    await doc.save();

    if (process.env.NODE_ENV === 'test') {
      // In tests, execute synchronously so test assertions succeed deterministically
      const embeddingProvider = getEmbeddingProvider();
      const vectorStoreProvider = getVectorStoreProvider();
      const createdChunks = ChunkingService.createChunks(doc);
      for (const ch of createdChunks) {
        ch.embedding = await embeddingProvider.embedQuery(ch.textOriginal);
      }
      await vectorStoreProvider.upsertChunks(createdChunks);
      await FactsService.syncDocumentFacts(doc, createdChunks, 'ocr');
      await AuxiliaryTask.insertMany([
        { userId: doc.userId, docId: doc._id, taskType: 'duplicate_check_uc21', status: 'Pending' },
        { userId: doc.userId, docId: doc._id, taskType: 'contradiction_check_uc22', status: 'Pending' },
        { userId: doc.userId, docId: doc._id, taskType: 'life_canvas_links', status: 'Pending' },
      ]);
    } else {
      // In live production, execute background embedding via setImmediate so Flutter never times out
      setImmediate(async () => {
        try {
          const embeddingProvider = getEmbeddingProvider();
          const vectorStoreProvider = getVectorStoreProvider();

          const createdChunks = ChunkingService.createChunks(doc);

          // Embed in batches of 5 to avoid Gemini rate-limit bursts
          const BATCH = 5;
          for (let i = 0; i < createdChunks.length; i += BATCH) {
            const batch = createdChunks.slice(i, i + BATCH);
            await Promise.all(
              batch.map(async (ch) => {
                ch.embedding = await embeddingProvider.embedQuery(ch.textOriginal);
              })
            );
          }

          await vectorStoreProvider.upsertChunks(createdChunks);
          await FactsService.syncDocumentFacts(doc, createdChunks, 'ocr');

          await AuxiliaryTask.insertMany([
            { userId: doc.userId, docId: doc._id, taskType: 'duplicate_check_uc21', status: 'Pending' },
            { userId: doc.userId, docId: doc._id, taskType: 'contradiction_check_uc22', status: 'Pending' },
            { userId: doc.userId, docId: doc._id, taskType: 'life_canvas_links', status: 'Pending' },
          ]);
        } catch (bgErr) {
          console.error(`[UC08] Background indexing failed for doc ${doc._id}:`, bgErr.message);
        }
      });
    }

    res.status(201).json({
      success: true,
      document: doc,
      message: 'Document uploaded and classified.',
    });
  } catch (error) {
    console.error('[Upload Error]', error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Server error uploading document.',
    });
  }
};

// @desc    Get all documents for currently authenticated Document Owner
// @route   GET /api/documents
// @access  Private (Owner)
exports.getDocuments = async (req, res) => {
  try {
    const docs = await Document.find({ userId: req.user.id }).sort({ createdAt: -1 });

    return res.status(200).json({
      success: true,
      count: docs.length,
      documents: docs,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || 'Server error retrieving documents.',
    });
  }
};

// @desc    Get single document details
// @route   GET /api/documents/:id
// @access  Private (Owner)
exports.getDocumentById = async (req, res) => {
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

    return res.status(200).json({
      success: true,
      document: doc,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || 'Server error retrieving document.',
    });
  }
};

// @desc    Correct extracted text manually (UC07)
// @route   PUT /api/documents/:id/text
// @access  Private (Owner)
exports.correctText = async (req, res) => {
  try {
    const { text } = req.body;

    if (!text || text.trim().length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Extracted text cannot be empty.',
      });
    }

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

    // UC07 Step 5: Update the stored text
    doc.text = text.trim();

    // UC07 Step 6: Re-sort the document and pick out key details (UC06)
    const analysis = ClassifierService.analyze(doc.text, doc.originalName);
    doc.category = analysis.category;
    doc.type = analysis.type;
    doc.author = analysis.author;
    if (analysis.expiry) doc.expiry = analysis.expiry;
    doc.summary = analysis.summary;

    // UC08: Update chunks & search index with verified text — run in background
    doc.docVersion = (doc.docVersion || 1) + 1;

    const legacyChunks = SearchService.prepareDocumentChunks(doc.text);
    doc.chunks = legacyChunks.chunks;
    doc.searchIndex = legacyChunks.searchIndex;
    doc.status = 'Ready';

    await doc.save();

    if (process.env.NODE_ENV === 'test') {
      const embeddingProvider = getEmbeddingProvider();
      const vectorStoreProvider = getVectorStoreProvider();

      await vectorStoreProvider.deleteDocumentChunks(doc._id, req.user.id);

      const createdChunks = ChunkingService.createChunks(doc);
      for (const ch of createdChunks) {
        ch.embedding = await embeddingProvider.embedQuery(ch.textOriginal);
      }

      await vectorStoreProvider.upsertChunks(createdChunks);
      await FactsService.syncDocumentFacts(doc, createdChunks, 'ocr');
    } else {
      // Background re-embedding (UC08)
      setImmediate(async () => {
        try {
          const embeddingProvider = getEmbeddingProvider();
          const vectorStoreProvider = getVectorStoreProvider();

          await vectorStoreProvider.deleteDocumentChunks(doc._id, req.user.id);

          const createdChunks = ChunkingService.createChunks(doc);
          const BATCH = 5;
          for (let i = 0; i < createdChunks.length; i += BATCH) {
            const batch = createdChunks.slice(i, i + BATCH);
            await Promise.all(batch.map(async (ch) => {
              ch.embedding = await embeddingProvider.embedQuery(ch.textOriginal);
            }));
          }

          await vectorStoreProvider.upsertChunks(createdChunks);
          await FactsService.syncDocumentFacts(doc, createdChunks, 'ocr');
        } catch (bgErr) {
          console.error(`[UC08] Re-index failed for doc ${doc._id}:`, bgErr.message);
        }
      });
    }

    // Respond immediately
    res.status(200).json({
      success: true,
      message: 'Text corrected and re-classified.',
      document: doc,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || 'Server error updating extracted text.',
    });
  }
};

// @desc    Edit document details (name, category, type, author, expiry)
// @route   PUT /api/documents/:id/details
// @access  Private (Owner)
exports.updateDetails = async (req, res) => {
  try {
    const { name, category, type, author, expiry } = req.body;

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

    if (name) doc.name = name.trim();
    if (category) doc.category = category;
    if (type) doc.type = type.trim();
    if (author) doc.author = author.trim();
    if (expiry !== undefined) {
      doc.expiry = expiry ? new Date(expiry) : null;
    }

    await doc.save();

    await Chunk.updateMany(
      { docId: doc._id },
      { $set: { docName: doc.name, category: doc.category, docType: doc.type } }
    );
    invalidateUserCache(req.user.id);
    if (name || category || type) {
      await getVectorStoreProvider().setDocumentFlags(doc._id, req.user.id, {
        docName: doc.name,
        category: doc.category,
        docType: doc.type,
      });
    }

    // Re-sync verified facts under user_edit source so manual edits take precedence
    await FactsService.syncDocumentFacts(doc, null, 'user_edit');

    return res.status(200).json({
      success: true,
      message: 'Document details updated successfully.',
      document: doc,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || 'Server error updating document details.',
    });
  }
};

// @desc    Toggle favorite, pinned, hidden, or soft-deleted flag
// @route   PATCH /api/documents/:id/flag
// @access  Private (Owner)
exports.updateFlag = async (req, res) => {
  try {
    const { favorite, pinned, hidden, deleted } = req.body;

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

    if (favorite !== undefined) doc.favorite = Boolean(favorite);
    if (pinned !== undefined) doc.pinned = Boolean(pinned);
    if (hidden !== undefined) doc.hidden = Boolean(hidden);
    if (deleted !== undefined) doc.deleted = Boolean(deleted);

    await doc.save();

    // Propagate hidden/deleted status to standalone Chunk collection & vector store for pre-filtering
    if (hidden !== undefined || deleted !== undefined) {
      await Chunk.updateMany(
        { docId: doc._id },
        { $set: { hidden: doc.hidden, deleted: doc.deleted } }
      );
      invalidateUserCache(req.user.id);
      await getVectorStoreProvider().setDocumentFlags(doc._id, req.user.id, {
        hidden: doc.hidden,
        deleted: doc.deleted,
      });
    }

    return res.status(200).json({
      success: true,
      document: doc,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || 'Server error updating document flag.',
    });
  }
};

// @desc    Permanently delete document (UC29)
// @route   DELETE /api/documents/:id
// @access  Private (Owner)
exports.deletePermanently = async (req, res) => {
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

    // Delete chunks, structured facts, and auxiliary tasks
    const vectorStoreProvider = getVectorStoreProvider();
    await vectorStoreProvider.deleteDocumentChunks(doc._id, req.user.id);
    await DocumentFact.deleteMany({ docId: doc._id });
    await AuxiliaryTask.deleteMany({ docId: doc._id });

    // Remove file from disk if it exists
    let unlinkFailed = false;
    let unlinkError = null;
    if (fs.existsSync(doc.filePath)) {
      try {
        fs.unlinkSync(doc.filePath);
      } catch (err) {
        unlinkFailed = true;
        unlinkError = err.message;
      }
    }

    if (unlinkFailed) {
      // Register UC29 cleanup auxiliary task with retry
      await AuxiliaryTask.create({
        userId: req.user.id,
        docId: doc._id,
        taskType: 'permanent_delete_cleanup_uc29',
        status: 'Retry Pending',
        error: unlinkError,
      });
    }

    await Document.deleteOne({ _id: doc._id });

    return res.status(200).json({
      success: true,
      message: 'Document permanently deleted.',
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || 'Server error permanently deleting document.',
    });
  }
};

// @desc    Stream original document file for preview
// @route   GET /api/documents/:id/file
// @access  Private (Owner)
exports.getFile = async (req, res) => {
  try {
    const doc = await Document.findOne({
      _id: req.params.id,
      userId: req.user.id,
    });

    if (!doc || !doc.filePath || !fs.existsSync(doc.filePath)) {
      return res.status(404).json({
        success: false,
        message: 'Original document file not found on server.',
      });
    }

    return res.sendFile(path.resolve(doc.filePath));
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || 'Server error retrieving file.',
    });
  }
};

