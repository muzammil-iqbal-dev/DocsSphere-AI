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
const PreviewService = require('../services/previewService');
const { reportTechnicalIssue } = require('../services/technicalIssueService');

const MAX_EDITED_TEXT_LENGTH = 200000;
const previewJobs = new Set();
function pageRecords(result, fallbackText, expectedCount = 1) {
  const pages = Array.isArray(result.structuredPages) ? result.structuredPages : [];
  if (!pages.length) return Array.from({ length: Math.max(1, Math.min(expectedCount || 1, 100)) }, (_, i) => ({ index: i + 1, title: `Page ${i + 1}`, text: i === 0 ? fallbackText : '', blocks: i === 0 ? [{ type: 'paragraph', text: fallbackText }] : [] }));
  return pages.slice(0, 100).map((p, i) => ({ index: i + 1, title: p.title || `Page ${i + 1}`, text: p.text || '', blocks: p.blocks || [] }));
}
function startPreviewGeneration(doc) {
  const id = doc._id;
  const ownerId = doc.userId;
  const jobId = String(id);
  if (previewJobs.has(jobId)) return;
  previewJobs.add(jobId);
  setImmediate(async () => {
    try {
      const rendered = await PreviewService.generateDocumentPreviews(doc.filePath, doc.mimeType, id);
      const physicalCount = Math.min(100, rendered.pageCount || doc.pages.length);
      const aligned = PreviewService.alignPagesToCount(doc.pages, physicalCount);
      await Document.updateOne({ _id: id, userId: ownerId }, { $set: { previewStatus: rendered.pageCount ? 'ready' : 'failed', pageCount: physicalCount, pages: aligned, previewError: '' } });
    } catch (err) {
      await Document.updateOne({ _id: id, userId: ownerId }, { $set: { previewStatus: 'failed', previewError: err.message } });
      await reportTechnicalIssue('Document preview', 'Preview generation failed', 'A document page preview could not be generated.');
      console.warn(`[Preview] Generation failed for ${id}: ${err.message}`);
    } finally {
      previewJobs.delete(jobId);
    }
  });
}

async function reindexEditedDocument(doc, userId) {
  const provider = getVectorStoreProvider();
  await provider.deleteDocumentChunks(doc._id, userId);
  const chunks = ChunkingService.createChunks(doc, doc.pages.map((p) => ({ pageNo: p.index, text: p.text })));
  const embeddings = getEmbeddingProvider();
  for (const chunk of chunks) chunk.embedding = await embeddings.embedDocument(ChunkingService.buildEmbeddingText(chunk));
  await provider.upsertChunks(chunks);
  await FactsService.syncDocumentFacts(doc, chunks, 'user_edit');
  invalidateUserCache(userId);
}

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
      await reportTechnicalIssue('Text extraction', 'OCR or parser failed', 'A file could not be read by the configured text extraction pipeline.');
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
    doc.pages = pageRecords(ocrResult, ocrResult.text, ocrResult.pages || 1);
    doc.pageCount = doc.pages.length;
    startPreviewGeneration(doc);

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
    // Per spec: doc status = 'Pending' while indexing. Becomes 'Ready' once index committed.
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
      const createdChunks = ChunkingService.createChunks(doc, doc.pages.map((page) => ({ pageNo: page.index, text: page.text })));
      for (const ch of createdChunks) {
        ch.embedding = await embeddingProvider.embedDocument(ChunkingService.buildEmbeddingText(ch));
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

          const createdChunks = ChunkingService.createChunks(doc, doc.pages.map((page) => ({ pageNo: page.index, text: page.text })));

          // Embed in batches of 5 to avoid Gemini rate-limit bursts
          const BATCH = 5;
          for (let i = 0; i < createdChunks.length; i += BATCH) {
            const batch = createdChunks.slice(i, i + BATCH);
            await Promise.all(
              batch.map(async (ch) => {
                ch.embedding = await embeddingProvider.embedDocument(ChunkingService.buildEmbeddingText(ch));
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
          await reportTechnicalIssue('Search indexing', 'Document indexing failed', 'A document could not be added to semantic search.');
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
    await reportTechnicalIssue('Document processing', 'Upload processing failed', 'A document upload could not be processed.');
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
      hidden: false,
      deleted: false,
    });

    if (!doc) {
      return res.status(404).json({
        success: false,
        message: 'Document not found.',
      });
    }

    // Recover documents left pending when the server restarted during rendering.
    if (doc.previewStatus === 'pending' && !previewJobs.has(String(doc._id))) {
      startPreviewGeneration(doc);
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

exports.getPageImage = async (req, res) => {
  try {
  const doc = await Document.findOne({ _id: req.params.id, userId: req.user.id, hidden: false, deleted: false });
  if (!doc) return res.status(404).json({ success: false, message: 'Document not found.' });
  const idx = Number(req.params.index);
  if (!Number.isInteger(idx) || idx < 1 || idx > doc.pageCount) return res.status(404).json({ success: false, message: 'Page not found.' });
  const imageSize = req.query.size === 'thumb' ? 'thumb' : 'full';
  let imagePath = PreviewService.getPageImagePath(doc._id, idx, imageSize);
  if (!imagePath && doc.previewStatus === 'ready') {
    await PreviewService.generatePagePreview(doc.filePath, doc.mimeType, doc._id, idx, imageSize);
    imagePath = PreviewService.getPageImagePath(doc._id, idx, imageSize);
  }
  if (!imagePath) return res.status(doc.previewStatus === 'pending' ? 202 : 404).json({ success: false, previewStatus: doc.previewStatus, message: 'Page image is not available.' });
  return res.type('png').sendFile(path.resolve(imagePath));
  } catch (err) { return res.status(500).json({ success: false, message: err.message || 'Could not retrieve page image.' }); }
};

exports.editPage = async (req, res) => {
  try {
  const idx = Number(req.params.index);
  if (!Number.isInteger(idx) || idx < 1) return res.status(400).json({ success: false, message: 'Invalid page index.' });
  if (typeof req.body.text !== 'string' || !req.body.text.trim() || req.body.text.length > MAX_EDITED_TEXT_LENGTH) return res.status(400).json({ success: false, message: `Page text must contain 1–${MAX_EDITED_TEXT_LENGTH} characters.` });
  const doc = await Document.findOne({ _id: req.params.id, userId: req.user.id, hidden: false, deleted: false });
  if (!doc) return res.status(404).json({ success: false, message: 'Document not found.' });
  const page = doc.pages.find((p) => p.index === idx);
  if (!page) return res.status(404).json({ success: false, message: 'Page not found.' });
  const clean = req.body.text.replace(/<[^>]*>/g, '').trim();
  page.text = clean; page.edited = true; page.blocks = clean.split(/\n+/).filter(Boolean).map((line) => ({ type: 'paragraph', text: line }));
  doc.text = doc.pages.map((p) => p.text).filter(Boolean).join('\n');
  doc.edited = true; doc.docVersion += 1;
  const indexed = SearchService.prepareDocumentChunks(doc.text); doc.chunks = indexed.chunks; doc.searchIndex = indexed.searchIndex;
  await doc.save();
  try { await reindexEditedDocument(doc, req.user.id); } catch (err) { return res.status(500).json({ success: false, message: `Text saved, but indexing failed: ${err.message}`, document: doc }); }
  return res.json({ success: true, document: doc });
  } catch (err) { return res.status(500).json({ success: false, message: err.message || 'Could not save page text.' }); }
};

exports.reprocessDocument = async (req, res) => {
  try {
    const doc = await Document.findOne({ _id: req.params.id, userId: req.user.id, hidden: false, deleted: false });
    if (!doc) return res.status(404).json({ success: false, message: 'Document not found.' });
    const result = await OcrService.extractText(doc.filePath, doc.mimeType);
    if (result.status === 'Failed') throw new Error(result.error || 'Text extraction failed.');
    doc.text = result.text; doc.pages = pageRecords(result, result.text, result.pages); doc.pageCount = doc.pages.length;
    const analysis = ClassifierService.analyze(doc.text, doc.originalName);
    doc.category = analysis.category; doc.type = analysis.type; doc.author = analysis.author; doc.summary = analysis.summary;
    if (analysis.expiry) doc.expiry = analysis.expiry;
    doc.previewStatus = 'pending'; doc.previewError = ''; doc.docVersion += 1;
    const indexed = SearchService.prepareDocumentChunks(doc.text); doc.chunks = indexed.chunks; doc.searchIndex = indexed.searchIndex;
    await doc.save(); PreviewService.deletePreviewAssets(doc._id); startPreviewGeneration(doc);
    await reindexEditedDocument(doc, req.user.id);
    return res.json({ success: true, document: doc });
  } catch (err) { return res.status(500).json({ success: false, message: err.message }); }
};

exports.replaceFile = async (req, res) => {
  let replacementCommitted = false;
  try {
  if (!req.file) return res.status(400).json({ success: false, message: 'Replacement file is required.' });
  const doc = await Document.findOne({ _id: req.params.id, userId: req.user.id, hidden: false, deleted: false });
  if (!doc) { fs.unlinkSync(req.file.path); return res.status(404).json({ success: false, message: 'Document not found.' }); }
  const oldPath = doc.filePath;
  const result = await OcrService.extractText(req.file.path, req.file.mimetype);
  if (result.status === 'Failed') { fs.unlinkSync(req.file.path); return res.status(422).json({ success: false, message: result.error || 'Replacement could not be processed.' }); }
  await getVectorStoreProvider().deleteDocumentChunks(doc._id, req.user.id); PreviewService.deletePreviewAssets(doc._id);
  const analysis = ClassifierService.analyze(result.text, req.file.originalname);
  doc.filePath = req.file.path; doc.originalName = req.file.originalname; doc.mimeType = req.file.mimetype; doc.size = req.file.size;
  doc.text = result.text; doc.pages = pageRecords(result, result.text, result.pages); doc.pageCount = doc.pages.length; doc.docVersion += 1; doc.previewStatus = 'pending'; doc.previewError = ''; doc.edited = false;
  doc.category = analysis.category; doc.type = analysis.type; doc.author = analysis.author; doc.summary = analysis.summary;
  if (analysis.expiry) doc.expiry = analysis.expiry;
  const indexed = SearchService.prepareDocumentChunks(doc.text); doc.chunks = indexed.chunks; doc.searchIndex = indexed.searchIndex;
  await doc.save(); replacementCommitted = true;
  if (oldPath && fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
  startPreviewGeneration(doc); await reindexEditedDocument(doc, req.user.id);
  return res.json({ success: true, document: doc });
  } catch (err) {
    if (!replacementCommitted && req.file && req.file.path && fs.existsSync(req.file.path)) { try { fs.unlinkSync(req.file.path); } catch (_) {} }
    return res.status(500).json({ success: false, message: err.message || 'Could not replace document file.' });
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
        ch.embedding = await embeddingProvider.embedDocument(ChunkingService.buildEmbeddingText(ch));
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
              ch.embedding = await embeddingProvider.embedDocument(ChunkingService.buildEmbeddingText(ch));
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
    PreviewService.deletePreviewAssets(doc._id);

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
      hidden: false,
      deleted: false,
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

