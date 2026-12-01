// Structured Facts Store (DocSphereAI Typed Entity Store)
const mongoose = require('mongoose');

const documentFactSchema = new mongoose.Schema(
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
    fieldName: {
      type: String,
      required: true,
      index: true, // e.g. 'cnic_number', 'passport_number', 'gpa', 'expiry_date', 'holder_name', 'issuing_authority'
    },
    value: {
      type: String,
      required: true,
    },
    normalizedValue: {
      type: String,
      required: true,
    },
    pageNo: {
      type: Number,
      default: 1,
    },
    sourceQuote: {
      type: String,
      required: true,
    },
    sourceChunkId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Chunk',
      default: null,
    },
    source: {
      type: String,
      enum: ['ocr', 'user_edit'],
      default: 'ocr',
    },
  },
  {
    timestamps: true,
    autoIndex: false,
  }
);

documentFactSchema.index({ userId: 1, fieldName: 1, docVersion: 1 });

const DocumentFact = mongoose.models.DocumentFact || mongoose.model('DocumentFact', documentFactSchema);

module.exports = DocumentFact;

