// In-memory pipeline metrics counters with structured snapshot/reset.
// Every fallback increments a counter AND emits a log line (no document text logged).
const state = {
  gemini_fallback_count: {}, // stage -> count
  qdrant_fallback_count: 0,
  heuristic_route_count: 0,
  heuristic_route_by_intent: {},
  ocr_low_quality_page_count: 0,
  verifier_reject_count: {}, // reason -> count
  verifier_reject_total: 0,
  assistant_query_count: 0,
  not_found_count: 0,
  route_counts: {},
  route_fallback_count: 0,
  qdrant_mongo_mismatch_count: 0,
  retrieval_recall_at_k: {
    5: { hits: 0, total: 0 },
    10: { hits: 0, total: 0 },
    20: { hits: 0, total: 0 },
  },
};

function incGeminiFallback(stage) {
  const key = String(stage || 'unknown');
  state.gemini_fallback_count[key] = (state.gemini_fallback_count[key] || 0) + 1;
  console.log(`[Metrics] gemini_fallback_count stage=${key} total=${state.gemini_fallback_count[key]}`);
}

function incQdrantFallback(reason = '') {
  state.qdrant_fallback_count += 1;
  console.log(`[Metrics] qdrant_fallback_count total=${state.qdrant_fallback_count} reason=${reason || 'unavailable'}`);
}

function incHeuristicRoute(intent = 'unknown') {
  state.heuristic_route_count += 1;
  state.heuristic_route_by_intent[intent] = (state.heuristic_route_by_intent[intent] || 0) + 1;
  console.log(`[Metrics] heuristic_route_count total=${state.heuristic_route_count} intent=${intent}`);
}

function incOcrLowQualityPage(docId = '') {
  state.ocr_low_quality_page_count += 1;
  console.log(`[Metrics] ocr_low_quality_page_count total=${state.ocr_low_quality_page_count} docId=${docId || 'n/a'}`);
}

function incVerifierReject(reason = 'unknown') {
  const key = String(reason || 'unknown');
  state.verifier_reject_count[key] = (state.verifier_reject_count[key] || 0) + 1;
  state.verifier_reject_total += 1;
  console.log(`[Metrics] verifier_reject_count reason=${key} total=${state.verifier_reject_count[key]}`);
}

function recordAssistantResult(type) {
  state.assistant_query_count += 1;
  if (type === 'not_found') state.not_found_count += 1;
}

function recordRoute(intent, { source = 'llm', fallbackUsed = false } = {}) {
  const key = `${source}:${intent || 'unknown'}`;
  state.route_counts[key] = (state.route_counts[key] || 0) + 1;
  if (fallbackUsed) state.route_fallback_count += 1;
  console.log(`[Route] intent=${intent || 'unknown'} source=${source} fallbackUsed=${fallbackUsed ? 1 : 0}`);
}

function recordRetrievalRecall(k, hit) {
  if (!state.retrieval_recall_at_k[k]) state.retrieval_recall_at_k[k] = { hits: 0, total: 0 };
  state.retrieval_recall_at_k[k].total += 1;
  if (hit) state.retrieval_recall_at_k[k].hits += 1;
}

function incQdrantMongoMismatch(detail = '') {
  state.qdrant_mongo_mismatch_count += 1;
  console.log(`[Metrics] qdrant_mongo_mismatch_count total=${state.qdrant_mongo_mismatch_count} ${detail}`);
}

function snapshot() {
  const recallAtK = {};
  for (const [k, v] of Object.entries(state.retrieval_recall_at_k)) {
    recallAtK[k] = v.total > 0 ? Number((v.hits / v.total).toFixed(4)) : null;
  }
  return {
    gemini_fallback_count: { ...state.gemini_fallback_count },
    qdrant_fallback_count: state.qdrant_fallback_count,
    heuristic_route_count: state.heuristic_route_count,
    heuristic_route_by_intent: { ...state.heuristic_route_by_intent },
    ocr_low_quality_page_count: state.ocr_low_quality_page_count,
    verifier_reject_count: { ...state.verifier_reject_count },
    verifier_reject_total: state.verifier_reject_total,
    assistant_query_count: state.assistant_query_count,
    not_found_count: state.not_found_count,
    not_found_rate: state.assistant_query_count > 0
      ? Number((state.not_found_count / state.assistant_query_count).toFixed(4))
      : 0,
    route_counts: { ...state.route_counts },
    route_fallback_count: state.route_fallback_count,
    qdrant_mongo_mismatch_count: state.qdrant_mongo_mismatch_count,
    retrieval_recall_at_k: { ...recallAtK, raw: state.retrieval_recall_at_k },
  };
}

function reset() {
  state.gemini_fallback_count = {};
  state.qdrant_fallback_count = 0;
  state.heuristic_route_count = 0;
  state.heuristic_route_by_intent = {};
  state.ocr_low_quality_page_count = 0;
  state.verifier_reject_count = {};
  state.verifier_reject_total = 0;
  state.assistant_query_count = 0;
  state.not_found_count = 0;
  state.route_counts = {};
  state.route_fallback_count = 0;
  state.qdrant_mongo_mismatch_count = 0;
  state.retrieval_recall_at_k = {
    5: { hits: 0, total: 0 },
    10: { hits: 0, total: 0 },
    20: { hits: 0, total: 0 },
  };
}

module.exports = {
  incGeminiFallback,
  incQdrantFallback,
  incHeuristicRoute,
  incOcrLowQualityPage,
  incVerifierReject,
  recordAssistantResult,
  recordRoute,
  recordRetrievalRecall,
  incQdrantMongoMismatch,
  snapshot,
  reset,
};
