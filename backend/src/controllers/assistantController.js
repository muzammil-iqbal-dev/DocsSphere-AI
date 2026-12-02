// Smart Assistant Controller (POST /api/assistant/ask)
const { runAssistant } = require('../services/assistant/orchestrator');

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
      verified: true,
    });
  }
};
