// Smart Assistant Controller (POST /api/assistant/ask)
const { runAssistant } = require('../services/assistant/orchestrator');
const PipelineTrace = require('../models/PipelineTrace');

function escapeRegex(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Owner-scoped debug trace lookup by traceId. Never exposes another user's trace.
exports.getTrace = async (req, res) => {
  try {
    const traceId = String(req.params.traceId || '').trim();
    if (!traceId) return res.status(400).json({ success: false, message: 'traceId is required.' });
    const trace = await PipelineTrace.findOne({ traceId, userId: req.user.id }).lean();
    if (!trace) return res.status(404).json({ success: false, message: 'Trace not found.' });
    return res.json({ success: true, trace });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Could not retrieve trace.' });
  }
};

// Owner-scoped debug trace lookup by query text (latest matching first).
exports.findTracesByQuery = async (req, res) => {
  try {
    const query = String(req.query.query || req.query.q || '').trim();
    const limit = Math.max(1, Math.min(50, Number(req.query.limit) || 10));
    const filter = { userId: req.user.id };
    if (query) filter.question = { $regex: escapeRegex(query), $options: 'i' };
    const traces = await PipelineTrace.find(filter).sort({ createdAt: -1 }).limit(limit).lean();
    return res.json({ success: true, count: traces.length, traces });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Could not retrieve traces.' });
  }
};

exports.ask = async (req, res) => {
  try {
    const rawText = req.body.text !== undefined ? req.body.text : req.body.question;
    const conversationId = req.body.conversationId;

    const result = await runAssistant({
      text: rawText,
      userId: req.user.id,
      conversationId,
    });

    const { httpStatus, ...payload } = result;
    return res.status(httpStatus || 200).json(payload);
  } catch (err) {
    console.warn('[AssistantController] Unexpected error degraded:', err.message);
    return res.status(200).json({
      success: true,
      conversationId: req.body.conversationId || `conv-${Date.now()}`,
      type: 'not_found',
      language: 'en',
      message: 'I could not complete that request right now. Please try again or upload a document.',
      items: [],
      sources: [],
      table: null,
      suggestedGoal: null,
      clarify: { question: '', options: [] },
      uploadSuggestion: { label: 'Upload Document' },
      followUps: ['How many documents do I have?', 'Show my uploaded documents'],
      confidence: 0,
      verified: false,
    });
  }
};

exports.askStream = async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  let closed = false;
  req.on('close', () => {
    closed = true;
  });

  const sendEvent = (event, data) => {
    if (closed || res.writableEnded) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  try {
    const rawText = req.body.text !== undefined ? req.body.text : req.body.question;
    const conversationId = req.body.conversationId;

    const result = await runAssistant({
      text: rawText,
      userId: req.user.id,
      conversationId,
      onStage: async (stage) => {
        sendEvent('stage', { stage });
      },
    });

    if (closed) return;

    if (result.httpStatus && result.httpStatus >= 400) {
      sendEvent('error', { status: result.httpStatus, message: result.message || 'Invalid request.' });
      return res.end();
    }

    const { httpStatus, ...payload } = result;
    // Stream provisional answer chunks before sending the final verified payload
    const words = String(payload.message || '').split(/(\s+)/);
    for (let i = 0; i < words.length; i += 6) {
      if (closed) break;
      const chunk = words.slice(i, i + 6).join('');
      if (chunk) sendEvent('delta', { text: chunk, provisional: true });
    }

    sendEvent('final', payload);
    if (!res.writableEnded) res.end();
  } catch (err) {
    sendEvent('error', {
      status: 200,
      message: err.message || 'Could not complete streaming request.',
    });
    if (!res.writableEnded) res.end();
  }
};
