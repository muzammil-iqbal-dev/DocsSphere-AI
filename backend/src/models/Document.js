// Document Model for MongoDB
const mongoose = require('mongoose');

const documentSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    name: {
      type: String,
      required: [true, 'Document name is required'],
      trim: true,
    },
    originalName: {
      type: String,
      required: true,
    },
    filePath: {
      type: String,
      required: true,
    },
    mimeType: {
      type: String,
      required: true,
    },
    size: {
      type: Number,
      required: true,
    },
    category: {
      type: String,
    },
    type: {
      type: String,
      default: 'Uploaded file',
    },
    status: {
      type: String,
      enum: [
        'Uploaded',
        'Queued',
        'Processing',
        'Needs Review',
        'Pending Sorting',
        'Pending Index',
        'Failed',
        'Ready',
      ],
      default: 'Processing',
      index: true,
    },
    processingStage: {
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
      default: 'Uploaded',
      index: true,
    },
    processingRun: { type: String, default: '', select: false },
    processingProgress: { type: String, default: '' },
    processingError: {
      type: String,
      default: '',
    },
    ocrConfidence: {
      type: Number,
      default: 0,
    },
    docVersion: {
      type: Number,
      default: 1,
      required: true,
      index: true,
    },
    text: {
      type: String,
      default: '',
    },
    pages: [
      {
        index: { type: Number, required: true },
        title: { type: String, default: '' },
        text: { type: String, default: '' },
        edited: { type: Boolean, default: false },
        quality: { type: mongoose.Schema.Types.Mixed, default: null },
        sourceQuality: { type: String, default: 'text_clean' },
        ocrLowQuality: { type: Boolean, default: false },
        isOcr: { type: Boolean, default: false },
        flags: { type: [String], default: [] },
        blocks: [
          {
            type: {
              type: String,
              enum: ['heading', 'paragraph', 'bullet', 'table'],
              default: 'paragraph',
            },
            text: { type: String, default: '' },
            rows: { type: [[String]], default: undefined },
          },
        ],
      },
    ],
    pageCount: {
      type: Number,
      default: 1,
    },
    previewStatus: {
      type: String,
      enum: ['pending', 'ready', 'failed'],
      default: 'pending',
    },
    previewError: {
      type: String,
      default: '',
    },
    edited: {
      type: Boolean,
      default: false,
    },
    chunks: [
      {
        text: String,
        chunkIndex: Number,
        keywords: [String],
        embedding: {
          type: [Number],
          default: [],
        },
      },
    ],
    searchIndex: {
      type: [String],
      default: [],
      index: true,
    },
    summary: {
      type: String,
      default: '',
    },
    documentPurpose: { type: String, default: '' },
    documentLanguage: { type: String, default: 'en' },
    importantDates: { type: [String], default: [] },
    topics: { type: [String], default: [] },
    entities: { type: [String], default: [] },
    keyTerms: { type: [String], default: [] },
    concepts: { type: [String], default: [] },
    subjectArea: { type: String, default: '' },
    aliases: { type: [String], default: [] },
    embeddingModel: { type: String, default: '' },
    embeddingDimension: { type: Number, default: 0 },
    indexVersion: { type: Number, default: 0 },
    semanticStatus: {
      type: String,
      enum: ['', 'Processing', 'Ready', 'Failed'],
      default: '',
    },
    author: {
      type: String,
      default: '',
    },
    expiry: {
      type: Date,
      default: null,
    },
    favorite: {
      type: Boolean,
      default: false,
    },
    pinned: {
      type: Boolean,
      default: false,
    },
    hidden: {
      type: Boolean,
      default: false,
    },
    deleted: {
      type: Boolean,
      default: false,
    },
    subcategory: { type: String, default: '' },
    secondaryCategories: { type: [String], default: [] },
    classificationConfidence: { type: Number, default: 0 },
    classificationEvidence: { type: [String], default: [] },
    classificationDocVersion: { type: Number, default: 0 },
    classificationSource: { type: String, default: '' },
    manuallyClassified: { type: Boolean, default: false, index: true },
    contentHash: { type: String, default: '', index: true },
  },
  {
    timestamps: true,
    autoIndex: false,
  }
);

module.exports = mongoose.model('Document', documentSchema);

