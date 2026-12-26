// Smart Assistant Pipeline Orchestrator (Stages 0 -> 6 + Conversation Memory)
const crypto = require('crypto');
const AssistantTurn = require('../../models/AssistantTurn');
const Document = require('../../models/Document');
const Chunk = require('../../models/Chunk');
const HybridSearchService = require('../hybridSearchService');
const bm25Index = require('../bm25Index');
const metrics = require('../metricsService');
const traceService = require('../traceService');
const { runStage0Guard, detectLanguageStyle } = require('./guard');
const { understand, ruleRoute, heuristicUnderstand } = require('./queryUnderstanding');
const { resolveTier0Lock } = require('./entityLock');
const { getCachedAnswer, setCachedAnswer } = require('./queryCache');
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
  if (/\b(expir\w*|how many|count|latest|recent|review|favou?rite|visa|scholarship|job|loan|summar\w*|compare|difference|help|hello|hi|passport\s*(no|num|number|id)|cnic\s*(no|num|number)|gpa|cgpa|issued\s+by|issuing\s+authority)\b/i.test(q)) {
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

  const trace = traceService.createTrace({ userId, conversationId, question: text });
  const result = await traceService.runWithTrace(trace, () =>
    runAssistantInner({ text, userId, conversationId, onStage, startMs, trace })
  );
  trace.latencyMs = Date.now() - startMs;
  if (result && result.success !== false) {
    trace.result = {
      type: result.type,
      verified: result.verified,
      confidence: result.confidence,
      sources: Array.isArray(result.sources) ? result.sources.length : 0,
    };
    metrics.recordAssistantResult(result.type);
    result.traceId = trace.traceId;
    if (result.debug) result.debug.traceId = trace.traceId;
  } else {
    trace.result = { type: 'invalid_request', message: result && result.message };
  }
  await traceService.persistTrace(trace);
  return result;
}

async function runAssistantInner({ text, userId, conversationId, onStage, startMs, trace }) {
  // ── Stage 0: Guard (length <= 500, empty check, advice scope guard) ─────────
  const guard = runStage0Guard(text);
  traceService.addStage('stage0_guard', { ok: guard.ok, type: guard.type || null, status: guard.status || 200, language: guard.language });
  if (!guard.ok) {
    if (guard.status === 400) {
      trace.intent = 'invalid_request';
      trace.route = 'stage0_reject';
      trace.routingSource = 'rule_guard';
      metrics.recordRoute('invalid_request', { source: 'rule_guard', fallbackUsed: false });
      return { httpStatus: 400, success: false, message: guard.message };
    }
    const latencyMs = Date.now() - startMs;
    trace.intent = 'out_of_scope';
    trace.route = 'out_of_scope';
    trace.routingSource = 'rule_guard';
    metrics.recordRoute('out_of_scope', { source: 'rule_guard', fallbackUsed: false });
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
        debug: { intent: 'out_of_scope', resolvedQuery: '', variants: [], latencyMs, traceId: trace.traceId },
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

  let lang = guard.language;

  // Load 60s-cached user library catalog + check short-TTL answer cache
  const catalog = await bm25Index.getLibraryCatalog(userId).catch(() => []);
  const catalogVersionKey = catalog.map((d) => `${d._id}:${d.docVersion || 1}:${d.status}:${d.chunkCount || 0}`).join('|');
  const hasPronounRef = /\b(usme|usmein|isme|ismein|uski|uska|uske|iska|iski|iske|that doc|this doc|wo wali|woh wali|it|its|same)\b/i.test(guard.text);
  const cachedHit = !hasPronounRef ? getCachedAnswer(userId, guard.text, catalogVersionKey) : null;
  if (cachedHit) {
    const latencyMs = Date.now() - startMs;
    trace.intent = cachedHit.debug?.intent || 'find_documents';
    trace.route = trace.intent;
    trace.routingSource = 'answer_cache';
    traceService.addStage('stage1_route', { intent: trace.intent, source: 'answer_cache', path: 'tier0_cache' });
    return {
      httpStatus: 200,
      ...buildStableResponse({
        ...cachedHit,
        conversationId,
        debug: { ...(cachedHit.debug || {}), latencyMs, cached: true, traceId: trace.traceId },
      }),
    };
  }

  // Tier-0 Deterministic Entity/Title Lock (zero LLM, < 50ms)
  const tier0 = resolveTier0Lock(guard.text, history, catalog);
  if (Array.isArray(tier0.disambiguateCandidates) && tier0.disambiguateCandidates.length >= 2 && tier0.isLookupIntent) {
    const latencyMs = Date.now() - startMs;
    const items = tier0.disambiguateCandidates.map((ld) => ({
      label: ld.name,
      state: (ld.chunkCount || 0) === 0 || ld.status === 'Failed' || ld.status === 'Needs Review' ? 'needs_review' : 'found',
      document: {
        id: String(ld._id),
        name: ld.name,
        category: ld.category || 'Other',
        type: ld.type || 'Document',
        expiry: ld.expiry || null,
        status: ld.status,
      },
      snippet: ld.summary ? ld.summary.slice(0, 160) : ld.name,
      page: 1,
    }));
    const msg = lang === 'roman_ur'
      ? `Is naam se milti-julti ${items.length} files mili hain. Aap kis file ko dekhna chahte hain?`
      : `Found ${items.length} matching documents in your library. Which one are you looking for?`;
    const resp = buildStableResponse({
      conversationId,
      type: 'documents',
      language: lang,
      message: msg,
      items,
      sources: items.map((it) => ({ docId: it.document.id, name: it.document.name, page: 1, quote: (it.snippet || it.document.name).slice(0, 140), openUrl: `/api/documents/${it.document.id}/file` })),
      followUps: items.slice(0, 3).map((it) => (lang === 'roman_ur' ? `${it.document.name} ka khulasa batao` : `Summarize ${it.document.name}`)),
      confidence: 0.75,
      verified: true,
      debug: { intent: 'find_documents', resolvedQuery: tier0.norm.normalizedText, variants: items.map((it) => it.document.name), latencyMs, traceId: trace.traceId },
    });
    return { httpStatus: 200, ...resp };
  }
  if (tier0.lockedDoc && tier0.isLookupIntent) {
    const ld = tier0.lockedDoc;
    const isUnindexed = (ld.chunkCount || 0) === 0 || ld.status === 'Failed' || ld.status === 'Needs Review';
    const docCard = {
      label: ld.name,
      state: isUnindexed ? 'needs_review' : 'found',
      document: {
        id: String(ld._id),
        name: ld.name,
        category: ld.category || 'Other',
        type: ld.type || 'Document',
        expiry: ld.expiry || null,
        status: ld.status,
      },
      snippet: ld.summary ? ld.summary.slice(0, 160) : (isUnindexed ? `Status: ${ld.status} (${ld.processingError || '0 indexed chunks — reprocess or edit pages'})` : ld.name),
      page: 1,
    };
    const msg = isUnindexed
      ? (lang === 'roman_ur'
          ? `Aapki file "${ld.name}" library mein maujood hai, lekin abhi iska status "${ld.status}" hai (${ld.chunkCount || 0} indexed chunks). Aap isay reprocess ya page edit kar sakte hain.`
          : `Found "${ld.name}" in your library, but its current status is "${ld.status}" (${ld.chunkCount || 0} indexed chunks). You can reprocess or edit it from Document Details.`)
      : (lang === 'roman_ur'
          ? `Yeh rahi aapki "${ld.name}" wali file:`
          : `Found "${ld.name}" in your library:`);
    const latencyMs = Date.now() - startMs;
    trace.intent = 'find_documents';
    trace.route = 'tier0_entity_lock';
    trace.routingSource = 'tier0_lock';
    traceService.addStage('stage1_route', { intent: 'find_documents', source: 'tier0_lock', matchType: tier0.matchType, docId: String(ld._id) });
    const resp = buildStableResponse({
      conversationId,
      type: 'documents',
      language: lang,
      message: msg,
      items: [docCard],
      sources: [{ docId: String(ld._id), name: ld.name, page: 1, quote: (ld.summary || ld.name).slice(0, 140), openUrl: `/api/documents/${ld._id}/file` }],
      followUps: buildFollowUps('find_documents', lang, ld.name),
      confidence: tier0.lockScore || 0.95,
      verified: true,
      debug: { intent: 'find_documents', resolvedQuery: tier0.norm.normalizedText, variants: [ld.name], latencyMs, traceId: trace.traceId },
    });
    setCachedAnswer(userId, guard.text, catalogVersionKey, resp);
    return { httpStatus: 200, ...resp };
  }

  // Tier-0 Exact Page Lookup on locked doc (e.g., "usme page 2 pe kya likha hai")
  if (tier0.lockedDoc && tier0.pageRef) {
    const ld = tier0.lockedDoc;
    const pNum = tier0.pageRef;
    const pageChunks = await Chunk.find({
      userId,
      docId: ld._id,
      hidden: false,
      deleted: false,
      chunkKind: 'content',
      $or: [{ pageNumber: pNum }, { pageNo: pNum }],
    }).sort({ chunkIndex: 1 }).limit(3).lean();

    let pageText = pageChunks.map((c) => c.textOriginal).join('\n').trim();
    let effectivePage = pNum;
    if (!pageText) {
      const fullDoc = await Document.findOne({ _id: ld._id, userId, hidden: false, deleted: false }).select('pages').lean();
      const pagesArr = fullDoc && Array.isArray(fullDoc.pages) ? fullDoc.pages : [];
      const pg = pagesArr.find((p) => Number(p.index) === pNum);
      if (pg && pg.text) {
        pageText = pg.text.trim();
      } else if (pagesArr.length > 0 && pNum > pagesArr.length) {
        effectivePage = pagesArr[0].index || 1;
        pageText = (pagesArr[0].text || '').trim();
      }
    }
    if (pageText) {
      const snippet = pageText.slice(0, 320);
      const latencyMs = Date.now() - startMs;
      const pageNote = effectivePage !== pNum
        ? (lang === 'roman_ur'
            ? `"${ld.name}" mein sirf ${effectivePage} page(s) hain (Page ${pNum} maujood nahi). Page ${effectivePage} ka text: ${snippet}`
            : `"${ld.name}" only has ${effectivePage} extracted page(s) (Page ${pNum} does not exist). Page ${effectivePage}: ${snippet}`)
        : (lang === 'roman_ur'
            ? `"${ld.name}" ke Page ${effectivePage} par yeh likha hai: ${snippet}`
            : `On Page ${effectivePage} of "${ld.name}": ${snippet}`);
      const resp = buildStableResponse({
        conversationId,
        type: 'answer',
        language: lang,
        message: pageNote,
        items: [{ label: ld.name, state: 'found', document: { id: String(ld._id), name: ld.name, category: ld.category || 'Other', type: ld.type || 'Document', expiry: ld.expiry || null }, snippet, page: effectivePage }],
        sources: [{ docId: String(ld._id), name: ld.name, page: effectivePage, quote: snippet.split(/\s+/).slice(0, 25).join(' '), openUrl: `/api/documents/${ld._id}/file` }],
        followUps: buildFollowUps('find_documents', lang, ld.name),
        confidence: 0.95,
        verified: true,
        debug: { intent: 'find_documents', resolvedQuery: `${ld.name} page ${effectivePage}`, variants: [ld.name], latencyMs, traceId: trace.traceId },
      });
      return { httpStatus: 200, ...resp };
    }
  }

  // Deterministic rule router takes precedence over the generic fast path so high-frequency
  // intents (summarize/compare/metadata/task/help/unclear) never get routed as find_documents.
  const deterministicRule = process.env.RAG_RULE_ROUTER === '0' ? null : ruleRoute(guard.text, history, []);

  // ── Fast Path vs Intelligent Path ──────────────────────────────────────────
  let fastResult = null;
  if (!deterministicRule && !tier0.lockedDoc && isEligibleForFastPath(guard.text, history)) {
    try {
      fastResult = await tryFastPath(guard.text, userId, onStage);
    } catch (_) {
      fastResult = null;
    }
  }

  let understanding;
  let result;

  if (fastResult) {
    understanding = {
      intent: 'find_documents',
      language: 'en',
      resolved_query: guard.text,
      search_variants: [guard.text],
    };
    result = fastResult;
    trace.intent = 'find_documents';
    trace.route = 'find_documents';
    trace.routingSource = 'rule_fast_path';
    metrics.recordRoute('find_documents', { source: 'rule_fast_path', fallbackUsed: false });
    traceService.addStage('stage1_route', { intent: 'find_documents', source: 'rule_fast_path', path: 'fast' });
  } else {
    // ── Stage 1: Understand (Tier-1 Deterministic when entity locked, else LLM) ──
    await onStage('Understanding your question');
    if (tier0.lockedDoc && !deterministicRule) {
      understanding = {
        ...heuristicUnderstand(tier0.norm.normalizedText || guard.text, history, catalog),
        _source: 'tier0_lock',
        lockedDocId: String(tier0.lockedDoc._id),
        resolved_query: `${tier0.lockedDoc.name} ${tier0.norm.normalizedText}`.trim(),
        search_variants: Array.from(new Set([
          tier0.norm.normalizedText,
          `${tier0.lockedDoc.name} ${tier0.norm.normalizedText}`,
          guard.text,
          tier0.lockedDoc.name,
        ])).slice(0, 4),
      };
    } else {
      understanding = await understand(guard.text, history, userId);
      if (tier0.lockedDoc) understanding.lockedDocId = String(tier0.lockedDoc._id);
    }
    lang = understanding.language || guard.language;
    const routeSource = understanding._source === 'tier0_lock'
      ? 'tier0_lock'
      : understanding._source === 'heuristic'
        ? 'heuristic'
        : understanding._source === 'rule'
          ? 'rule'
          : 'llm';
    trace.intent = understanding.intent;
    trace.route = understanding.intent;
    trace.routingSource = routeSource;
    if (routeSource === 'heuristic') metrics.incHeuristicRoute(understanding.intent);
    metrics.recordRoute(understanding.intent, { source: routeSource, fallbackUsed: false });
    traceService.addStage('stage1_route', {
      intent: understanding.intent,
      source: routeSource,
      path: 'intelligent',
      resolved_query: understanding.resolved_query,
      variants: understanding.search_variants || [],
      entities: understanding.entities || {},
      confidence: understanding.confidence || 0,
    });
    traceService.addRouteAttempt({ route: understanding.intent, source: routeSource, outcome: 'selected' });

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

  // Persist turns & trace in parallel without blocking response if DB is slow
  await Promise.all([
    AssistantTurn.insertMany([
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
    ]).catch(() => {}),
  ]);

  const latencyMs = Date.now() - startMs;
  // Log metadata only — never document text
  console.log(
    `[Assistant] traceId=${trace.traceId} intent=${understanding.intent} route=${trace.route} routingSource=${trace.routingSource} fallbackLevel=${result.fallbackLevel ?? 0} type=${result.type} latencyMs=${latencyMs}`
  );
  traceService.addStage('finalize', {
    type: result.type,
    fallbackLevel: result.fallbackLevel ?? 0,
    verified: result.verified !== false,
    sources: (result.sources || []).length,
    items: (result.items || []).length,
    latencyMs,
  });

  const finalPayload = buildStableResponse({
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
      routingSource: trace.routingSource,
      traceId: trace.traceId,
    },
    retrievalError: result.retrievalError === true,
  });
  if (!hasPronounRef) setCachedAnswer(userId, guard.text, catalogVersionKey, finalPayload);

  return {
    httpStatus: 200,
    ...finalPayload,
  };
}

module.exports = { runAssistant };
