// Conversation Turn Memory for Smart Assistant (7-day TTL)
const mongoose = require('mongoose');

const assistantTurnSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    conversationId: {
      type: String,
      required: true,
      index: true,
    },
    role: {
      type: String,
      enum: ['user', 'assistant'],
      required: true,
    },
    text: {
      type: String,
      required: true,
    },
    resolvedQuery: {
      type: String,
      default: '',
    },
    docIds: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Document',
      },
    ],
    docNames: {
      type: [String],
      default: [],
    },
    intent: {
      type: String,
      default: '',
    },
    createdAt: {
      type: Date,
      default: Date.now,
      expires: 604800, // 7 days TTL
    },
  },
  {
    timestamps: false,
  }
);

assistantTurnSchema.index({ userId: 1, conversationId: 1, createdAt: -1 });

const AssistantTurn =
  mongoose.models.AssistantTurn || mongoose.model('AssistantTurn', assistantTurnSchema);

module.exports = AssistantTurn;
