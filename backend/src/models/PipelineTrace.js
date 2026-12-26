// Persisted end-to-end assistant pipeline trace (owner-scoped, TTL 30 days)
const mongoose = require('mongoose');

const pipelineTraceSchema = new mongoose.Schema(
  {
    traceId: { type: String, required: true, unique: true, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    conversationId: { type: String, default: '', index: true },
    question: { type: String, default: '' },
    intent: { type: String, default: '' },
    route: { type: String, default: '' },
    routingSource: { type: String, default: '' },
    routeAttempts: { type: [mongoose.Schema.Types.Mixed], default: [] },
    fallbacks: { type: [mongoose.Schema.Types.Mixed], default: [] },
    stages: { type: [mongoose.Schema.Types.Mixed], default: [] },
    events: { type: [mongoose.Schema.Types.Mixed], default: [] },
    retrieval: { type: mongoose.Schema.Types.Mixed, default: null },
    verification: { type: mongoose.Schema.Types.Mixed, default: null },
    result: { type: mongoose.Schema.Types.Mixed, default: null },
    latencyMs: { type: Number, default: 0 },
    createdAt: { type: Date, default: Date.now, expires: 2592000 }, // 30-day TTL
  },
  { timestamps: false }
);

pipelineTraceSchema.index({ userId: 1, createdAt: -1 });
pipelineTraceSchema.index({ userId: 1, question: 1, createdAt: -1 });

module.exports = mongoose.models.PipelineTrace || mongoose.model('PipelineTrace', pipelineTraceSchema);
