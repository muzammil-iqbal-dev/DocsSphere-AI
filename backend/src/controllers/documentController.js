// UC04, UC05, UC06, UC07: Document Controller
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const Document = require('../models/Document');
const Chunk = require('../models/Chunk');
const DocumentFact = require('../models/DocumentFact');
const AuxiliaryTask = require('../models/AuxiliaryTask');
const OcrService = require('../services/ocrService');
const ClassifierService = require('../services/classifierService');
const SearchService = require('../services/searchService');
const FactsService = require('../services/factsService');
const { getVectorStoreProvider, invalidateUserCache } = require('../providers/vectorStoreProvider');
const PreviewService = require('../services/previewService');
const { reportTechnicalIssue } = require('../services/technicalIssueService');
const {
  enqueueDocumentJob,
  cancelJobsForDocument,
  drainDocumentJobs,
  setOnDocumentExtractedHook,
} = require('../services/processingQueueService');

setOnDocumentExtractedHook((doc) => startPreviewGeneration(doc));
const { indexDocument } = require('../services/semanticIndexService');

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
  try {
    await indexDocument(doc);
  } catch (error) {
    await Document.updateOne({ _id: doc._id, userId }, { $set: { status: 'Pending Index' } });
    throw error;
  }
  doc.status = 'Ready';
  await doc.save();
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

    // 1. Create Document with initial "Uploaded" status & enqueue persistent background job (UC04/UC08)
    const doc = await Document.create({
      userId: req.user.id,
      name: originalname.replace(/\.[^/.]+$/, '').trim(),
      originalName: originalname,
      filePath,
      mimeType: mimetype,
      size,
      status: 'Uploaded',
      processingStage: 'Queued',
      category: 'Uncategorized',
      type: 'Uploaded file',
      summary: 'File received. Queued for background text extraction and semantic indexing...',
    });

    await enqueueDocumentJob({
      userId: req.user.id,
      docId: doc._id,
      docVersion: doc.docVersion || 1,
      jobType: 'ingest_document',
    });

    if (process.env.NODE_ENV === 'test' && req.query.async !== '1') {
      await drainDocumentJobs(doc._id);
    }

    const responseDocument = await Document.findById(doc._id);
    res.status(201).json({
      success: true,
      document: responseDocument || doc,
      message: 'Document uploaded and queued for background processing.',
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
    const docs = await Document.find({ userId: req.user.id })
      .select('-pages -chunks -searchIndex -pageDiagnostics -text')
      .sort({ createdAt: -1 })
      .lean();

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

// @desc    Get lightweight processing & preview status for a document
// @route   GET /api/documents/:id/status
// @access  Private (Owner)
exports.getDocumentStatus = async (req, res) => {
  try {
    const doc = await Document.findOne({
      _id: req.params.id,
      userId: req.user.id,
      deleted: false,
    })
      .select('status processingStage processingError semanticStatus previewStatus pageCount docVersion')
      .lean();

    if (!doc) {
      return res.status(404).json({ success: false, message: 'Document not found.' });
    }

    return res.status(200).json({
      success: true,
      ...doc,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || 'Server error retrieving document status.',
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
    doc.status = 'Processing';
    await doc.save();
    let result;
    try { result = await OcrService.extractText(doc.filePath, doc.mimeType); }
    catch (ocrError) {
      doc.status = 'Failed';
      doc.ocrConfidence = 0;
      await doc.save();
      return res.status(422).json({ success: false, message: ocrError.message || 'File could not be opened.', document: doc });
    }
    if (result.status === 'Failed') {
      doc.status = 'Failed';
      doc.ocrConfidence = 0;
      await doc.save();
      return res.status(422).json({ success: false, message: result.error || 'Text extraction failed.', document: doc });
    }
    if (!String(result.text || '').trim()) {
      doc.status = 'Needs Review';
      doc.ocrConfidence = result.confidence || 20;
      await doc.save();
      return res.status(422).json({ success: false, message: 'No searchable text was extracted. Please correct the text or upload a clearer file.', document: doc });
    }
    doc.text = result.text; doc.pages = pageRecords(result, result.text, result.pages); doc.pageCount = doc.pages.length;
    const analysis = ClassifierService.analyze(doc.text, doc.originalName);
    if (!doc.manuallyClassified) {
      doc.category = analysis.category;
      doc.type = analysis.type;
      doc.author = analysis.author;
      doc.summary = analysis.summary;
    }
    doc.previewStatus = 'pending'; doc.previewError = ''; doc.docVersion += 1;
    const indexed = SearchService.prepareDocumentChunks(doc.text); doc.chunks = indexed.chunks; doc.searchIndex = indexed.searchIndex;
    await doc.save(); PreviewService.deletePreviewAssets(doc._id); startPreviewGeneration(doc);
    await reindexEditedDocument(doc, req.user.id);
    return res.json({ success: true, document: doc });
  } catch (err) {
    if (req.params.id) await Document.updateOne({ _id: req.params.id, userId: req.user.id }, { $set: { status: 'Pending Index' } }).catch(() => {});
    return res.status(500).json({ success: false, message: err.message });
  }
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
  if (!String(result.text || '').trim()) { fs.unlinkSync(req.file.path); return res.status(422).json({ success: false, message: 'No searchable text was extracted from the replacement file.' }); }
  PreviewService.deletePreviewAssets(doc._id);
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
    doc.edited = true;
    if (Array.isArray(doc.pages) && doc.pages.length > 0) {
      doc.pages[0].text = text.trim();
      doc.pages[0].edited = true;
      doc.pages[0].blocks = text.trim().split(/\n+/).filter(Boolean).map((line) => ({ type: 'paragraph', text: line }));
      for (let i = 1; i < doc.pages.length; i++) {
        if (!doc.pages[i].edited) doc.pages[i].text = '';
      }
    }

    // UC07 Step 6: Re-sort the document and pick out key details (UC06)
    const analysis = ClassifierService.analyze(doc.text, doc.originalName);
    doc.category = analysis.category;
    doc.type = analysis.type;
    doc.author = analysis.author;
    if (analysis.expiry) doc.expiry = analysis.expiry;
    doc.summary = analysis.summary;

    // UC08: Update chunks & search index with verified text — run in background
    doc.docVersion = (doc.docVersion || 1) + 1;
    doc.status = 'Processing';

    await doc.save();

    if (process.env.NODE_ENV === 'test') {
      await reindexEditedDocument(doc, req.user.id);
    } else {
      setImmediate(async () => {
        try { await reindexEditedDocument(doc, req.user.id); }
        catch (bgErr) { console.error(`[UC08] Re-index failed for doc ${doc._id}:`, bgErr.message); }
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
      if (doc.deleted) {
        await cancelJobsForDocument(doc._id);
      }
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

    // Cancel pending jobs, then delete chunks, structured facts, and auxiliary tasks
    await cancelJobsForDocument(doc._id);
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
    // PreviewService.deletePreviewAssets(doc._id); // Commented out to prevent deletion before replacement index is ready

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

// @desc    Reveal document location in local OS File Explorer (Windows/macOS/Linux)
// @route   POST /api/documents/:id/reveal
// @access  Private (Owner)
exports.revealDocumentLocation = async (req, res) => {
  try {
    const doc = await Document.findOne({
      _id: req.params.id,
      userId: req.user.id,
      deleted: false,
    });

    if (!doc) {
      return res.status(404).json({
        success: false,
        message: 'Document not found.',
      });
    }

    const candidates = [doc.sourcePath, doc.filePath]
      .map((p) => (p ? String(p).trim() : ''))
      .filter(Boolean);
    const target = candidates.find((p) => fs.existsSync(p));

    if (!target) {
      return res.status(404).json({
        success: false,
        message: 'Document file is not available on local disk.',
      });
    }

    const absPath = path.resolve(target);
    if (process.platform === 'win32') {
      const winPath = absPath.replace(/\//g, '\\');
      const child = spawn('explorer.exe', [`/select,${winPath}`], {
        detached: true,
        stdio: 'ignore',
      });
      child.unref();
    } else if (process.platform === 'darwin') {
      const child = spawn('open', ['-R', absPath], {
        detached: true,
        stdio: 'ignore',
      });
      child.unref();
    } else {
      const child = spawn('xdg-open', [path.dirname(absPath)], {
        detached: true,
        stdio: 'ignore',
      });
      child.unref();
    }

    return res.status(200).json({
      success: true,
      revealedPath: absPath,
      message: `Opened in File Explorer: ${path.basename(absPath)}`,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || 'Server error revealing file location.',
    });
  }
};

