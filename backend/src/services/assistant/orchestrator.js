// Smart Assistant Pipeline Orchestrator (Stages 0 -> 6 + Conversation Memory)
const crypto = require('crypto');
const AssistantTurn = require('../../models/AssistantTurn');
const Document = require('../../models/Document');
const HybridSearchService = require('../hybridSearchService');
const { runStage0Guard, detectLanguageStyle } = require('./guard');
const { understand } = require('./queryUnderstanding');
const { runMetadataQuery } = require('./metadataQueryService');
const {
  handleSearchAndCompose,
  handleSummarizeDoc,
  handleCompareDocs,
  handlePrepareTask,
  composeGroundedRag,
  filterByStrictDocTypes,
  buildFollowUps,
} = require('./composer');

function isEligibleForFastPath(text, history) {
  const q = String(text || '').trim().toLowerCase();
  if (!q || q.split(/\s+/).length < 3) return false;
  if (detectLanguageStyle(text) !== 'en') return false;
  if (history && history.length > 0 && /\b(it|its|that|this|those|same|previous)\b/i.test(q)) return false;
  if (/\b(expir|how many|count|latest|recent|review|favou?rite|visa|scholarship|job|loan|summar|compare|difference|help|hello|hi|passport\s*(no|num|number|id)|cnic\s*(no|num|number)|gpa|cgpa|issued\s+by|issuing\s+authority)\b/i.test(q)) {
    return false;
  }
  return true;
}

async function tryFastPath(text, userId, onStage) {
  await onStage('Finding relevant documents');
  const searchResp = await HybridSearchService.search(text, userId, { limit: 12 });
  if (!searchResp || !searchResp.results || searchResp.results.length === 0) return null;
  if ((searchResp.maxDenseScore || 0) < 0.62) return null;

  const docIds = Array.from(new Set(searchResp.results.map((c) => String(c.docId)).filter(Boolean)));
  const activeDocs = await Document.find({
    _id: { $in: docIds },
    userId,
    hidden: false,
    deleted: false,
    status: 'Ready',
  })
    .select('_id name type category')
    .lean();
  const activeMap = new Map(activeDocs.map((d) => [String(d._id), d]));

  const docGroups = new Map();
  for (const ch of searchResp.results) {
    const did = ch.docId ? String(ch.docId) : '';
    const dbDoc = activeMap.get(did);
    if (!dbDoc) continue;
    if (!docGroups.has(did)) {
      docGroups.set(did, {
        docId: did,
        docName: dbDoc.name || ch.docName || 'Document',
        category: dbDoc.category || ch.category || 'Other',
        docType: dbDoc.type || ch.docType || 'Document',
        bestChunk: ch,
        bestEvidenceChunk: (ch.chunkKind || 'content') === 'content' ? ch : null,
        chunks: [ch],
        maxDenseScore: ch.denseScore || 0,
        rerankScore: 2,
      });
    } else if (docGroups.get(did).chunks.length < 3) {
      docGroups.get(did).chunks.push(ch);
    }
  }

  const docs = Array.from(docGroups.values()).slice(0, 5);
  const flatChunks = [];
  for (const d of docs) {
    for (const ch of d.chunks) {
      if ((ch.chunkKind || 'content') === 'content') flatChunks.push(ch);
    }
  }
  if (flatChunks.length === 0) return null;

  const understanding = {
    intent: 'find_documents',
    language: 'en',
    resolved_query: text,
    search_variants: [text],
    entities: {},
  };
  const filtered = filterByStrictDocTypes(
    { docs, chunks: flatChunks, confidence: searchResp.maxDenseScore, passedGate: true },
    understanding,
    text
  );
  if (!filtered.passedGate || filtered.chunks.length === 0) return null;

  await onStage('Reading supporting information');
  await onStage('Preparing your answer');
  const composed = await composeGroundedRag(understanding, text, userId, filtered);
  if (!composed || composed.llmAbstained) return null;
  return { ...composed, fallbackLevel: 0, executionPath: 'fast' };
}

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

async function runAssistant({ text, userId, conversationId: inputConvId, onStage: onStageCb }) {
  const onStage = typeof onStageCb === 'function' ? onStageCb : async () => {};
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

  // ── Fast Path vs Intelligent Path ──────────────────────────────────────────
  let fastResult = null;
  if (isEligibleForFastPath(guard.text, history)) {
    try {
      fastResult = await tryFastPath(guard.text, userId, onStage);
    } catch (_) {
      fastResult = null;
    }
  }

  let understanding;
  let lang = guard.language;
  let result;

  if (fastResult) {
    understanding = {
      intent: 'find_documents',
      language: 'en',
      resolved_query: guard.text,
      search_variants: [guard.text],
    };
    result = fastResult;
  } else {
    // ── Stage 1: Understand (Intelligent Path) ──────────────────────────────
    await onStage('Understanding your question');
    understanding = await understand(guard.text, history, userId);
    lang = understanding.language || guard.language;

    // ── Stage 2: Route by intent ────────────────────────────────────────────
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
          await onStage('Finding relevant documents');
          result = {
            ...(await runMetadataQuery(understanding, userId)),
            confidence: 1,
            verified: true,
            followUps: buildFollowUps('metadata_query', lang),
            fallbackLevel: 0,
          };
          break;

        case 'summarize_doc':
          await onStage('Finding relevant documents');
          await onStage('Preparing your answer');
          result = await handleSummarizeDoc(understanding, guard.text, userId, history);
          break;

        case 'compare_docs':
          await onStage('Finding relevant documents');
          await onStage('Preparing your answer');
          result = await handleCompareDocs(understanding, guard.text, userId);
          break;

        case 'prepare_task':
          await onStage('Finding relevant documents');
          await onStage('Preparing your answer');
          result = await handlePrepareTask(understanding, guard.text, userId);
          break;

        case 'fact_question':
        case 'find_documents':
        default:
          await onStage('Finding relevant documents');
          await onStage('Reading supporting information');
          await onStage('Preparing your answer');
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
        verified: false,
        fallbackLevel: 4,
      };
    }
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
