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
      enum: [
        'Academic',
        'Research',
        'Identity',
        'Finance',
        'Legal',
        'Licence',
        'Career',
        'Presentations',
        'Other',
        'Uncategorized',
      ],
      default: 'Uncategorized',
    },
    type: {
      type: String,
      default: 'Uploaded file',
    },
    status: {
      type: String,
      enum: [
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
  },
  {
    timestamps: true,
    autoIndex: false,
  }
);

module.exports = mongoose.model('Document', documentSchema);

