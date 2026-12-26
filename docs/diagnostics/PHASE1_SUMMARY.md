# Phase 1 — Instrumentation & Traced Baseline Summary

Run date: 2026-12-26 (UTC)
Dataset: `backend/test/fixtures/golden_queries.json` (71 queries)
Vector store: Qdrant (`docsphere_chunks`), embeddings: Gemini

Artifacts:
- `docs/diagnostics/baseline_initial_embedding2.json` — first instrumented LLM-enabled baseline (`gemini-embedding-2`, `gemini-3.5-flash-lite`), 100% trace coverage
- `docs/diagnostics/baseline.json` — comparable pre-fix baseline (deterministic offline, `gemini-embedding-001`, all fix flags disabled), 100% trace coverage
- `docs/diagnostics/traced_baseline.json` — same comparable baseline with tracing enabled (stage/route/fallback/verification traces persisted)
- `docs/diagnostics/baseline_run.log` — console log for the comparable baseline
- `docs/diagnostics/final.json` — final evaluation after fixes (deterministic offline, 100% trace coverage)
- `docs/diagnostics/FINAL_REPORT.md` — full Phase 1–4 report

> Quota note: during diagnostics the Gemini free-tier quotas were exhausted (`gemini-embedding-2` 1,000 embed req/day; `gemini-3.5-flash-lite` 500 generate req/day). The initial LLM-enabled baseline completed before exhaustion; the comparable baseline and final runs use `RAG_FORCE_OFFLINE_LLM=1` with `gemini-embedding-001` and the on-disk embedding cache so both runs exercise the same deterministic fallback chain. See `FINAL_REPORT.md` §0 for details.

## 1. What fraction of golden queries fail?

Initial instrumented baseline (LLM enabled): **4 of 71 fail (5.63%)** — #11, #23, #43, #51.
Comparable pre-fix baseline (offline deterministic): **7 of 71 fail (9.86%)** — #1, #11, #51, #58, #64, #66, #67.
Final (offline deterministic, all fixes): **1 of 71 fails (1.41%)** — #66 (requires generative LLM phrasing “not explicitly”; quotas exhausted).

| Metric | Comparable baseline | Final | Initial LLM baseline |
|---|---:|---:|---:|
| Passed / Failed | 64 / 7 | 70 / 1 | 67 / 4 |
| Intent accuracy | 95.77% | 100.0% | 97.2% |
| Retrieval Recall@5 | 96.43% | 100.0% | 98.2% |
| Concept recall | 94.12% | 100.0% | 94.1% |
| MRR | 0.9375 | 0.9821 | 0.957 |
| Answer accuracy | 93.75% | 100.0% | 95.3% |
| Citation precision | 94.64% | 100.0% | 96.4% |
| Complete source links | 82.22% | 100.0% | 82.0% |
| Correct abstention | 85.71% | 100.0% | 100.0% |
| `not_found_rate` | 7.04% | 5.63% | 7.04% |
| Trace persistence | 100% | 100% | 100% |

## 2. First stage where traces diverge from expected

Initial LLM baseline failure stages: `stage1_intent_routing` 2 (#11, #43), `stage3_retrieval` 1 (#23), `stage5_source_citation` 1 (#51).

Comparable pre-fix baseline failure stages: `stage1_intent_routing` 2 (#11, #58), `stage3_retrieval` 3 (#23, #66, #67), `stage5_source_citation` 1 (#51), `stage5_compose` 1 (#1).

Final failure stage: `stage5_compose` 1 (#66 expected answer text missing — requires LLM).

## 3. Counter snapshot

- Initial LLM baseline: gemini fallback `{query_understanding: 2, rerank: 1, compose: 2}`; heuristic routes 2; verifier rejects 0; qdrant fallback 1 (transient); `not_found_rate` 0.0704; recall@5 0.9821; qdrant↔mongo mismatch 0.
- Final offline: gemini fallback `{query_understanding: 35, rerank: 32, compose: 45}` (forced offline); heuristic routes 35; rule routes 16 + rule fast path 18; `not_found_rate` 0.0563; recall@5 1.0; qdrant↔mongo mismatch 0.

## 4. Instrumentation added

- `backend/src/services/metricsService.js` — in-memory counters with log line per increment and `snapshot()`.
- `backend/src/models/PipelineTrace.js` + `backend/src/services/traceService.js` — owner-scoped persisted trace (stages, route attempts, fallbacks, retrieval variant contributions, verifier reasons), 30-day TTL.
- `PipelineTrace` persistence wired into `runAssistant` (guard, fast path, intelligent path), coverage 100% in both eval runs.
- Retrieval logs variant list, per-variant top chunks, and which variant contributed each fused chunk.
- Verifier logs per-claim rejection reason codes and increments `verifier_reject_count`.
- Debug lookup:
  - API (Owner-only, owner-scoped): `GET /api/assistant/debug/traces/:traceId`, `GET /api/assistant/debug/traces?query=...&limit=10`
  - CLI: `node backend/scripts/diagnostics/getTrace.js --traceId <id>` or `--query "<text>" [--userId <id>] [--limit N]`
- Evaluation harness writes structured JSON via `--output`, computes per-query `first_divergence`, persists traces for every query.
