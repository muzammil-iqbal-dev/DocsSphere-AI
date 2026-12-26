// Persistent MongoDB-Backed Document Processing Job Queue
// Provides durable background execution, deduplication, retries with backoff,
// server-restart recovery, cancellation on delete, and controlled concurrency.
const os = require('os');
const ProcessingJob = require('../models/ProcessingJob');
const Document = require('../models/Document');
const AuxiliaryTask = require('../models/AuxiliaryTask');
const OcrService = require('./ocrService');
const ClassifierService = require('./classifierService');
const SearchService = require('./searchService');
const { indexDocument } = require('./semanticIndexService');
const { reportTechnicalIssue } = require('./technicalIssueService');

const WORKER_ID = `${os.hostname()}-${process.pid}`;
const STALE_LOCK_MS = 2 * 60 * 1000;

let _pollTimer = null;
let _activeCount = 0;
let _concurrency = 2;
let _isRunning = false;
let _onDocumentExtractedHook = null;

function setOnDocumentExtractedHook(fn) {
  _onDocumentExtractedHook = typeof fn === 'function' ? fn : null;
}

async function enqueueDocumentJob({ userId, docId, docVersion = 1, jobType = 'ingest_document', autoTick = true }) {
  const dedupeKey = `${docId}:${docVersion}:${jobType}`;
  const now = new Date();
  const job = await ProcessingJob.findOneAndUpdate(
    { dedupeKey },
    {
      $setOnInsert: {
        userId,
        docId,
        docVersion,
        jobType,
        dedupeKey,
        maxAttempts: 3,
      },
      $set: {
        status: 'Queued',
        stage: 'Queued',
        nextRunAt: now,
        lastError: '',
      },
    },
    { upsert: true, new: true }
  );

  await Document.updateOne(
    { _id: docId, userId },
    { $set: { processingStage: 'Queued', processingError: '' } }
  ).catch(() => { });

  if (autoTick) {
    setImmediate(() => {
      tickWorker().catch(() => { });
    });
  }

  return job;
}

async function cancelJobsForDocument(docId) {
  if (!docId) return;
  await ProcessingJob.updateMany(
    { docId, status: { $in: ['Queued', 'Running'] } },
    { $set: { status: 'Cancelled', lockedAt: null, lockedBy: '' } }
  ).catch(() => { });
}

async function recoverStaleJobs() {
  const cutoff = new Date(Date.now() - STALE_LOCK_MS);
  const res = await ProcessingJob.updateMany(
    { status: 'Running', lockedAt: { $lt: cutoff } },
    { $set: { status: 'Queued', nextRunAt: new Date(), lockedAt: null, lockedBy: '' } }
  ).catch(() => ({ modifiedCount: 0 }));
  return res.modifiedCount || 0;
}

async function claimNextJob() {
  const now = new Date();
  return ProcessingJob.findOneAndUpdate(
    {
      status: 'Queued',
      nextRunAt: { $lte: now },
    },
    {
      $set: {
        status: 'Running',
        lockedAt: now,
        lockedBy: WORKER_ID,
      },
      $inc: { attempts: 1 },
    },
    {
      sort: { nextRunAt: 1, createdAt: 1 },
      new: true,
    }
  );
}

async function updateJobStage(jobId, docId, stage) {
  await Promise.all([
    ProcessingJob.updateOne({ _id: jobId }, { $set: { stage } }).catch(() => { }),
    Document.updateOne({ _id: docId }, { $set: { processingStage: stage } }).catch(() => { }),
  ]);
}

async function processClaimedJob(job) {
  let phase = 'Starting worker';
  const doc = await Document.findById(job.docId);
  if (!doc || doc.deleted) {
    await ProcessingJob.updateOne(
      { _id: job._id },
      { $set: { status: 'Cancelled', lockedAt: null, lockedBy: '' } }
    );
    return;
  }

  // Version validation: skip superseded jobs
  if ((doc.docVersion || 1) !== (job.docVersion || 1)) {
    await ProcessingJob.updateOne(
      { _id: job._id },
      { $set: { status: 'Cancelled', lockedAt: null, lockedBy: '' } }
    );
    return;
  }

  try {
    await Document.updateOne({ _id: doc._id, deleted: { $ne: true }, docVersion: (job.docVersion || 1) === 1 ? { $in: [0, 1, null] } : job.docVersion, status: { $in: ['Uploaded', 'Queued', 'Processing', 'Pending Sorting', 'Pending Index'] } }, { $set: { status: 'Processing', processingError: '' } }).catch(() => { });
    // Stage 1: Extract text + metadata if not yet extracted (or ingest_document with empty text)
    if (job.jobType === 'ingest_document' && (!doc.text || doc.status === 'Uploaded')) {
      await updateJobStage(job._id, doc._id, 'Extracting text');
      phase = 'Reading file';
      const ocrResult = await OcrService.extractText(doc.filePath, doc.mimeType);

      // Re-check deletion/version after async OCR
      const freshDoc = await Document.findById(doc._id);
      if (!freshDoc || freshDoc.deleted || (freshDoc.docVersion || 1) !== (job.docVersion || 1)) {
        await ProcessingJob.updateOne({ _id: job._id }, { $set: { status: 'Cancelled', lockedAt: null, lockedBy: '' } });
        return;
      }

      if (ocrResult.status === 'Failed') {
        const extractionError = /timeout|timed out/i.test(String(ocrResult.error || '')) ? 'Text extraction timed out.' : 'Failed to extract text from file.';
        await reportTechnicalIssue('Text extraction', 'OCR or parser failed', 'A file could not be read by the configured text extraction pipeline.');
        await Document.updateOne(
          { _id: doc._id },
          {
            $set: {
              status: 'Failed',
              processingStage: 'Failed',
              processingError: extractionError,
              ocrConfidence: 0,
              summary: extractionError,
            },
          }
        );
        await ProcessingJob.updateOne(
          { _id: job._id },
          { $set: { status: 'Failed', stage: 'Failed', lastError: extractionError, lockedAt: null, lockedBy: '' } }
        );
        return;
      }

      doc.text = ocrResult.text;
      doc.ocrConfidence = ocrResult.confidence;
      const pages = Array.isArray(ocrResult.structuredPages) && ocrResult.structuredPages.length
        ? ocrResult.structuredPages.slice(0, 100).map((p, i) => ({
          index: i + 1,
          title: p.title || `Page ${i + 1}`,
          text: p.text || '',
          blocks: p.blocks || [],
        }))
        : [{
          index: 1,
          title: 'Page 1',
          text: ocrResult.text || '',
          blocks: ocrResult.text ? [{ type: 'paragraph', text: ocrResult.text }] : [],
        }];
      doc.pages = pages;
      doc.pageCount = pages.length;

      phase = 'Classifying file';
      const analysis = ClassifierService.analyze(doc.text, doc.originalName);
      doc.category = analysis.category;
      doc.type = analysis.type;
      doc.author = analysis.author;
      if (analysis.expiry) doc.expiry = analysis.expiry;
      doc.summary = analysis.summary;
      if (analysis.suggestedName) doc.name = analysis.suggestedName;

      phase = 'Preparing search';
      const legacyChunks = SearchService.prepareDocumentChunks(doc.text);
      doc.chunks = legacyChunks.chunks;
      doc.searchIndex = legacyChunks.searchIndex;

      if (ocrResult.status === 'Needs Review') {
        doc.status = 'Needs Review';
        doc.processingStage = 'Ready';
        await doc.save();
        if (_onDocumentExtractedHook) _onDocumentExtractedHook(doc);
        await ProcessingJob.updateOne(
          { _id: job._id },
          { $set: { status: 'Completed', stage: 'Ready', completedAt: new Date(), lockedAt: null, lockedBy: '' } }
        );
        return;
      }

      phase = 'Saving extracted text';
      doc.status = 'Processing';
      await doc.save();
      if (_onDocumentExtractedHook) _onDocumentExtractedHook(doc);
    }

    // Stages 2-4: Semantic understanding, embeddings, and Qdrant/MongoDB indexing
    phase = 'Indexing';
    await indexDocument(doc, {
      onStage: async (stage) => {
        phase = stage;
        await updateJobStage(job._id, doc._id, stage);
      },
    });

    await AuxiliaryTask.insertMany([
      { userId: doc.userId, docId: doc._id, taskType: 'duplicate_check_uc21', status: 'Pending' },
      { userId: doc.userId, docId: doc._id, taskType: 'contradiction_check_uc22', status: 'Pending' },
      { userId: doc.userId, docId: doc._id, taskType: 'life_canvas_links', status: 'Pending' },
    ]).catch(() => { });

    await Document.updateOne(
      { _id: doc._id },
      { $set: { status: 'Ready', processingStage: 'Ready', processingError: '' } }
    );
    await ProcessingJob.updateOne(
      { _id: job._id },
      { $set: { status: 'Completed', stage: 'Ready', completedAt: new Date(), lockedAt: null, lockedBy: '' } }
    );
  } catch (err) {
    const kind = String(err?.code || err?.name || 'Error').replace(/[^A-Za-z0-9_]/g, '').slice(0, 40);
    const frame = String(err?.stack || '').split('\n').slice(1).find(s => s.includes('.js:'));
    const location = frame?.match(/[\w.-]+\.js:\d+/)?.[0] || 'unknown';
    console.error('[Document worker]', phase, kind, location);
    const safeError = /429|rate.?limit/i.test(String(err?.message || '')) ? 'Processing was rate-limited (HTTP 429). Retry later.' : /timeout|timed out/i.test(String(err?.message || '')) ? 'Processing timed out. Retry later.' : phase + ' failed (' + kind + '). Retry later.';
    const canRetry = (job.attempts || 1) < (job.maxAttempts || 3);
    if (canRetry) {
      const backoffMs = 2000 * (2 ** Math.min(4, job.attempts || 1));
      await Document.updateOne({ _id: doc._id, deleted: { $ne: true }, docVersion: (job.docVersion || 1) === 1 ? { $in: [0, 1, null] } : job.docVersion, status: { $in: ['Uploaded', 'Queued', 'Processing', 'Pending Sorting', 'Pending Index'] } }, { $set: { status: 'Queued', processingStage: 'Queued', processingError: safeError } }).catch(() => { });
      await ProcessingJob.updateOne(
        { _id: job._id },
        {
          $set: {
            status: 'Queued',
            stage: 'Queued',
            nextRunAt: new Date(Date.now() + backoffMs),
            lastError: safeError,
            lockedAt: null,
            lockedBy: '',
          },
        }
      );
    } else {
      await Document.updateOne(
        { _id: doc._id },
        { $set: { status: 'Failed', processingStage: 'Failed', processingError: safeError } }
      ).catch(() => { });
      await ProcessingJob.updateOne(
        { _id: job._id },
        {
          $set: {
            status: 'Failed',
            stage: 'Failed',
            lastError: safeError,
            lockedAt: null,
            lockedBy: '',
          },
        }
      );
      await reportTechnicalIssue('Search indexing', 'Document indexing failed', safeError).catch(() => { });
    }
  }
}

async function tickWorker() {
  if (_activeCount >= _concurrency) return;
  while (_activeCount < _concurrency) {
    const job = await claimNextJob();
    if (!job) break;
    _activeCount++;
    processClaimedJob(job)
      .catch((err) => console.error('[ProcessingQueue] Job error:', 'Processing job failed unexpectedly'))
      .finally(() => {
        _activeCount--;
        if (_isRunning) {
          setImmediate(() => tickWorker().catch(() => { }));
        }
      });
  }
}

async function drainDocumentJobs(docId, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await tickWorker();
    const pending = await ProcessingJob.countDocuments({
      docId,
      status: { $in: ['Queued', 'Running'] },
    });
    if (pending === 0 && _activeCount === 0) return true;
    await new Promise((r) => setTimeout(r, 80));
  }
  return false;
}

function startWorker({ concurrency = 2, pollMs = 2000 } = {}) {
  _concurrency = Math.max(1, concurrency);
  if (_isRunning) return;
  _isRunning = true;
  recoverStaleJobs()
    .then(() => tickWorker())
    .catch(() => { });
  _pollTimer = setInterval(() => {
    tickWorker().catch(() => { });
  }, pollMs);
  if (_pollTimer.unref) _pollTimer.unref();
}

function stopWorker() {
  _isRunning = false;
  if (_pollTimer) {
    clearInterval(_pollTimer);
    _pollTimer = null;
  }
}

module.exports = {
  enqueueDocumentJob,
  cancelJobsForDocument,
  recoverStaleJobs,
  processClaimedJob,
  tickWorker,
  drainDocumentJobs,
  startWorker,
  stopWorker,
  setOnDocumentExtractedHook,
};
