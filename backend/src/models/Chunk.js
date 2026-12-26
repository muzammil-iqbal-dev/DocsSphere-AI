// Separate Chunk Collection for Scalable Vector Search (Bypasses 16MB document boundary)
const mongoose = require('mongoose');

const chunkSchema = new mongoose.Schema(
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
      index: true,
    },
    docName: {
      type: String,
      required: true,
      trim: true,
    },
    docType: {
      type: String,
      default: 'Document',
    },
    category: {
      type: String,
      default: 'Other',
    },
    hidden: {
      type: Boolean,
      default: false,
      index: true,
    },
    deleted: {
      type: Boolean,
      default: false,
      index: true,
    },
    chunkIndex: {
      type: Number,
      required: true,
    },
    pageNo: {
      type: Number,
      default: 1,
    },
    pageNumber: {
      type: Number,
      default: 1,
    },
    sectionTitle: {
      type: String,
      default: '',
    },
    sourceQuality: {
      type: String,
      enum: ['text_clean', 'ocr_clean', 'ocr_low_quality'],
      default: 'text_clean',
      index: true,
    },
    charStart: {
      type: Number,
      default: 0,
    },
    charEnd: {
      type: Number,
      default: 0,
    },
    textOriginal: {
      type: String,
      required: true,
    },
    textNormalized: {
      type: String,
      required: true,
    },
    language: {
      type: String,
      default: 'en',
    },
    ocrConfidence: {
      type: Number,
      default: 100,
    },
    keywords: {
      type: [String],
      default: [],
    },
    topics: { type: [String], default: [] },
    subjectArea: { type: String, default: '' },
    chunkKind: {
      type: String,
      enum: ['content', 'enrichment', 'document_summary'],
      default: 'content',
      index: true,
    },
    embeddingModel: {
      type: String,
      required: true,
    },
    embeddingDim: {
      type: Number,
      required: true,
      default: 768,
    },
    embedding: {
      type: [Number],
      required: true,
    },
    contentHash: { type: String, default: '', index: true },
    concepts: { type: [String], default: [] },
  },
  {
    timestamps: true,
    autoIndex: false,
  }
);

// Compound indexes for fast pre-filtering & lifecycle isolation
chunkSchema.index({ userId: 1, hidden: 1, deleted: 1, docVersion: 1 });
chunkSchema.index({ docId: 1, docVersion: 1 });

const Chunk = mongoose.models.Chunk || mongoose.model('Chunk', chunkSchema);

module.exports = Chunk;

