// Smart Assistant Pipeline Orchestrator (Stages 0 -> 6 + Conversation Memory)
const crypto = require('crypto');
const AssistantTurn = require('../../models/AssistantTurn');
const { runStage0Guard } = require('./guard');
const { understand } = require('./queryUnderstanding');
const { runMetadataQuery } = require('./metadataQueryService');
const {
  handleSearchAndCompose,
  handleSummarizeDoc,
  handleCompareDocs,
  handlePrepareTask,
  buildFollowUps,
} = require('./composer');

function buildStableResponse({
  conversationId,
  type,
  language,
  message,
  items = [],
  sources = [],
  table = null,
  suggestedGoal = null,
  clarify = null,
  uploadSuggestion = null,
  followUps = [],
  confidence = 0,
  verified = true,
  debug = null,
  retrievalError = false,
}) {
  const payload = {
    success: true,
    conversationId,
    type,
    language,
    message,
    items,
    sources,
    table,
    suggestedGoal,
    clarify: clarify || { question: '', options: [] },
    uploadSuggestion,
    followUps,
    confidence,
    verified,
    ...(retrievalError ? { retrievalError: true } : {}),
  };

  if (process.env.ASSISTANT_DEBUG === '1' && debug) {
    payload.debug = debug;
  }

  return payload;
}

async function runAssistant({ text, userId, conversationId: inputConvId }) {
  const startMs = Date.now();
  const conversationId =
    (inputConvId && String(inputConvId).trim()) ||
    (crypto.randomUUID ? crypto.randomUUID() : `conv-${Date.now()}`);

  // ── Stage 0: Guard (length <= 500, empty check, advice scope guard) ─────────
  const guard = runStage0Guard(text);
  if (!guard.ok) {
    if (guard.status === 400) {
      return { httpStatus: 400, success: false, message: guard.message };
    }
    const latencyMs = Date.now() - startMs;
    console.log(`[Assistant] intent=out_of_scope latencyMs=${latencyMs} fallbackLevel=0`);
    return {
      httpStatus: 200,
      ...buildStableResponse({
        conversationId,
        type: guard.type,
        language: guard.language,
        message: guard.message,
        followUps: guard.followUps || [],
        confidence: 1,
        verified: true,
        debug: { intent: 'out_of_scope', resolvedQuery: '', variants: [], latencyMs },
      }),
    };
  }

  // Load last 4 conversation turns for follow-up pronoun resolution
  let history = [];
  try {
    const recent = await AssistantTurn.find({ userId, conversationId })
      .sort({ createdAt: -1 })
      .limit(4)
      .lean();
    history = recent.reverse();
  } catch (_err) {
    history = [];
  }

  // ── Stage 1: Understand ─────────────────────────────────────────────────────
  const understanding = await understand(guard.text, history, userId);
  const lang = understanding.language || guard.language;
  let result;

  // ── Stage 2: Route by intent ────────────────────────────────────────────────
  try {
    switch (understanding.intent) {
      case 'help':
        result = {
          type: 'help',
          message:
            lang === 'roman_ur'
              ? 'Salam! Main aapke uploaded documents dhoond sakta hoon, dates aur facts check kar sakta hoon, documents ka khulasa bana sakta hoon, aur visa/job/scholarship ke liye checklist check kar sakta hoon.'
              : 'Hi! I can search your uploaded documents in English, Urdu, or Roman Urdu, look up expiry dates and key facts, summarize or compare files, and check required checklists for tasks like visa or job applications.',
          followUps: buildFollowUps('help', lang),
          confidence: 1,
          verified: true,
          fallbackLevel: 0,
        };
        break;

      case 'unclear':
        result = {
          type: 'clarify',
          message:
            understanding.clarifying_question ||
            (lang === 'roman_ur'
              ? 'Barah-e-karam wazeh karein aap kya maloom karna chahte hain?'
              : 'Could you clarify which document or detail you are looking for?'),
          clarify: {
            question:
              understanding.clarifying_question ||
              (lang === 'roman_ur' ? 'Kis bare me madad chahiye?' : 'What would you like to check?'),
            options:
              understanding.clarifying_options && understanding.clarifying_options.length > 0
                ? understanding.clarifying_options.slice(0, 4)
                : lang === 'roman_ur'
                  ? ['Meri degree dikhao', 'Passport kab expire hoga?', 'Kya kuch expire ho raha hai?']
                  : ['Show my degree documents', 'When does my passport expire?', 'What is expiring soon?'],
          },
          followUps: [],
          confidence: 0.4,
          verified: true,
          fallbackLevel: 0,
        };
        break;

      case 'metadata_query':
        result = {
          ...(await runMetadataQuery(understanding, userId)),
          confidence: 1,
          verified: true,
          followUps: buildFollowUps('metadata_query', lang),
          fallbackLevel: 0,
        };
        break;

      case 'summarize_doc':
        result = await handleSummarizeDoc(understanding, guard.text, userId, history);
        break;

      case 'compare_docs':
        result = await handleCompareDocs(understanding, guard.text, userId);
        break;

      case 'prepare_task':
        result = await handlePrepareTask(understanding, guard.text, userId);
        break;

      case 'fact_question':
      case 'find_documents':
      default:
        result = await handleSearchAndCompose(understanding, guard.text, userId);
        break;
    }
  } catch (err) {
    // Never return a 500 to the user for assistant stage errors
    console.warn(`[Assistant] Degraded fallback due to error: ${err.message}`);
    result = {
      type: 'not_found',
      message:
        lang === 'roman_ur'
          ? 'Abhi sawal process karne me dikkat aayi. Barah-e-karam dobara koshish karein ya keywords se search karein.'
          : 'I could not complete that query right now. Please try rephrasing or uploading the relevant document.',
      items: [],
      sources: [],
      uploadSuggestion: { label: 'Upload Document' },
      followUps: buildFollowUps('help', lang),
      confidence: 0,
      verified: true,
      fallbackLevel: 4,
    };
  }

  // Persist user & assistant turns cleanly for conversation memory
  const citedDocIds = Array.from(
    new Set([
      ...(result.sources || []).map((s) => s.docId).filter(Boolean),
      ...(result.items || []).map((i) => i.document && i.document.id).filter(Boolean),
    ])
  );
  const citedDocNames = Array.from(
    new Set([
      ...(result.sources || []).map((s) => s.name).filter(Boolean),
      ...(result.items || []).map((i) => i.document && i.document.name).filter(Boolean),
    ])
  );

  await AssistantTurn.insertMany([
    {
      userId,
      conversationId,
      role: 'user',
      text: guard.text,
      resolvedQuery: understanding.resolved_query || guard.text,
      intent: understanding.intent,
    },
    {
      userId,
      conversationId,
      role: 'assistant',
      text: result.message || '',
      resolvedQuery: understanding.resolved_query || guard.text,
      docIds: citedDocIds,
      docNames: citedDocNames,
      intent: understanding.intent,
    },
  ]).catch(() => {});

  const latencyMs = Date.now() - startMs;
  // Log metadata only — never document text
  console.log(
    `[Assistant] intent=${understanding.intent} latencyMs=${latencyMs} fallbackLevel=${result.fallbackLevel ?? 0}`
  );

  return {
    httpStatus: 200,
    ...buildStableResponse({
      conversationId,
      type: result.type,
      language: lang,
      message: result.message,
      items: result.items || [],
      sources: result.sources || [],
      table: result.table || null,
      suggestedGoal: result.suggestedGoal || null,
      clarify: result.clarify || null,
      uploadSuggestion: result.uploadSuggestion || null,
      followUps: result.followUps || [],
      confidence: result.confidence || 0,
      verified: result.verified !== false,
      debug: {
        intent: understanding.intent,
        resolvedQuery: understanding.resolved_query,
        variants: understanding.search_variants || [],
        latencyMs,
      },
      retrievalError: result.retrievalError === true,
    }),
  };
}

module.exports = { runAssistant };
