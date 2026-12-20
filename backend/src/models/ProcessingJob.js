// Persistent Background Job Model for Asynchronous Document Processing
const mongoose = require('mongoose');

const processingJobSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    docId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Document',
      required: true,
      index: true,
    },
    docVersion: {
      type: Number,
      required: true,
      default: 1,
    },
    jobType: {
      type: String,
      enum: ['ingest_document', 'reindex_document', 'migrate_document'],
      default: 'ingest_document',
    },
    dedupeKey: {
      type: String,
      required: true,
      unique: true,
    },
    status: {
      type: String,
      enum: ['Queued', 'Running', 'Completed', 'Failed', 'Cancelled'],
      default: 'Queued',
      index: true,
    },
    stage: {
      type: String,
      enum: [
        'Uploaded',
        'Queued',
        'Extracting text',
        'Understanding document',
        'Generating embeddings',
        'Indexing',
        'Ready',
        'Needs Review',
        'Failed',
      ],
      default: 'Queued',
    },
    attempts: {
      type: Number,
      default: 0,
    },
    maxAttempts: {
      type: Number,
      default: 3,
    },
    nextRunAt: {
      type: Date,
      default: Date.now,
      index: true,
    },
    lockedAt: {
      type: Date,
      default: null,
    },
    lockedBy: {
      type: String,
      default: '',
    },
    lastError: {
      type: String,
      default: '',
    },
    completedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    autoIndex: false,
  }
);

processingJobSchema.index({ status: 1, nextRunAt: 1 });

const ProcessingJob =
  mongoose.models.ProcessingJob || mongoose.model('ProcessingJob', processingJobSchema);

module.exports = ProcessingJob;
