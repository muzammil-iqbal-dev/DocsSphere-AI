# DocSphereAI — RAG Diagnostics & Hardening: Final Report

Generated: 2026-12-26
Scope: Phase 1 (observability/tracing) → Phase 2 (stage diagnostics) → Phase 3 (prioritized fixes) → Phase 4 (validation).

## 0. Evaluation conditions (read first)

Three golden evaluations were run (71 queries, Qdrant `docsphere_chunks`, Gemini LLM/embeddings):

| Run | Model / Mode | Passed | Failed | File |
|---|---|---:|---:|---|
| Initial instrumented baseline (LLM enabled) | `gemini-embedding-2`, `gemini-3.5-flash-lite` | 67 | 4 | `baseline_initial_embedding2.json` |
| Comparable pre-fix baseline (deterministic offline) | `gemini-embedding-001`, `RAG_FORCE_OFFLINE_LLM=1`, all fix flags off | 64 | 7 | `baseline.json` / `traced_baseline.json` |
| Final (deterministic offline) | `gemini-embedding-001`, `RAG_FORCE_OFFLINE_LLM=1`, all fixes on | 70 | 1 | `final.json` |

Why the comparable baseline/final are offline: during long-running diagnostics the free-tier Gemini quotas were exhausted (`gemini-embedding-2`: 1,000 embed requests/day; `gemini-3.5-flash-lite`: 500 generate requests/day; 429 errors are recorded in `baseline.json` fallback traces). Both comparable runs therefore used the deterministic fallback chain (heuristic query understanding, RRF-order rerank, extractive/documents compose) with the same embedding model and on-disk embedding cache. All pipeline logic changes are still exercised; only generative LLM polish differs. An online final re-run command is provided in §6.

## 1. Baseline metrics vs final metrics

### Comparable evaluation (embedding-001, deterministic fallback mode)

| Metric | Baseline (`baseline.json`) | Final (`final.json`) | Delta |
|---|---:|---:|---:|
| Passed / Failed | 64 / 7 (90.14% pass) | 70 / 1 (98.59% pass) | +8.45 pp pass |
| Answer accuracy | 93.75% | 100.0% | +6.25 pp |
| Intent / route accuracy | 95.77% | 100.0% | +4.23 pp |
| Retrieval Recall@5 | 96.43% (54/56) | 100.0% (56/56) | +3.57 pp |
| Retrieval Recall@10 | 96.43% | 100.0% | +3.57 pp |
| Retrieval Recall@20 | 96.43% | 100.0% | +3.57 pp |
| Concept retrieval recall | 94.12% (16/17) | 100.0% (17/17) | +5.88 pp |
| MRR | 0.9375 | 0.9821 | +0.0446 |
| Citation precision | 94.64% | 100.0% | +5.36 pp |
| Complete source links | 82.22% | 100.0% | +17.78 pp |
| Exact answer accuracy | 0.0% (0/2) | 50.0% (1/2) | +50 pp |
| Unsupported claim rate | 0.0% | 0.0% | 0 |
| Correct abstention rate | 85.71% (6/7) | 100.0% (7/7) | +14.29 pp |
| `not_found_rate` | 7.04% (5/71) | 5.63% (4/71) | −1.41 pp |
| Latency P50 / P95 | 1137 ms / 3317 ms | 1305 ms / 11729 ms | — |
| Trace persistence coverage | 100% | 100% | — |

Initial LLM-enabled baseline reference (`baseline_initial_embedding2.json`): 67/71 pass (94.37%), intent 97.2%, Recall@5 98.2%, answer accuracy 95.3%, citation 96.4%, exact answer 100% (2/2), complete source links 82%, abstention 100%, `not_found_rate` 7.04%, failures #11, #23, #43, #51.

### Per-stage fallback counters

| Counter | LLM-enabled baseline | Offline baseline | Offline final |
|---|---:|---:|---:|
| `gemini_fallback_count.query_understanding` | 2 | 49 | 35 |
| `gemini_fallback_count.rerank` | 1 | 33 | 32 |
| `gemini_fallback_count.compose` | 2 | 43 | 45 |
| `heuristic_route_count` | 2 | 49 | 35 |
| `qdrant_fallback_count` | 1 (transient) | 0 | 0 |
| `ocr_low_quality_page_count` | 0 | 0 | 0 (golden docs are clean text; real-upload run = 1) |
| `verifier_reject_total` | 0 | 0 | 0 (diagnostic run = 24) |
| `route_fallback_count` | 0 | 0 | 0 (multi-route implemented; primary compose fallback answered first) |
| `qdrant_mongo_mismatch_count` | n/a | 0 | 0 |

Note: offline fallback counts are high by construction (`RAG_FORCE_OFFLINE_LLM=1` forces every LLM call to fall back). The final run used 14 deterministic rule-routed queries (summarize 3, compare 1, help 2, unclear 2, metadata 5, prepare_task 3 → 16; rule fast path handled 18 more). Every fallback increments a counter and emits a `[Metrics]` log line.

## 2. Root causes found (evidence-backed)

1. **Metadata sources had no clickable `openUrl`** — `baseline.json` failure #51 (`“kya kuch expire ho raha hai”`, `stage5_source_citation`), complete source links 82.22% before → 100% after.
2. **LLM/fast-path routing overrode clear intents** — `baseline.json` failures #11 (`summarize_doc` → `find_documents`), #58 (`prepare_task` → `find_documents`), #43; `intent_routing_quality_baseline.json` collisions `#11 summarize_doc->find_documents`, `#43 unclear->find_documents` (route accuracy 97.18%). The fast-path exclusion regex used `\bsummar\b`/`\bexpir\b`, which did not match “Summarize”/“expire”.
3. **Dynamic doc-type filter treated topic phrases as strict document types** — `final` trace #67 baseline routeAttempts showed `strict_retrieval: gate_or_empty` even though retrieval found `Regular Languages Notes`; `docTypeMatcher.extractDynamicPhrases` produced `"automata theory wali"` and filtered out every doc. Fixed by requiring `DYNAMIC_TYPE_HINTS` for dynamic strict types.
4. **Loose “closest document” fallback matched a single generic term** — baseline #64 (`hidden private note secret code`) returned `State Transition Notes`/`Regular Languages Notes` because the term “note” matched; hidden content itself was never leaked (correctly filtered) but the query should abstain. Fixed by requiring doc-type match, expansion-topic match, or ≥2 distinct query terms.
5. **Verifier missed digits embedded in alphanumeric IDs** — `verification_quality.json` false accept `ungrounded-number-5` (account `PK99HABB00112233` altered to `PK100...` was accepted because `\b\d+` never matched inside the ID). Fixed in `extractKeyEntityTokens` with digit-run extraction; false accept 4.17% → 0%.
6. **OCR quality was not gated per page** — `ocr_quality.json`: scanned image page with OCR confidence 30 and 7 words was flagged `ocr_low_quality` and excluded (`lowQualityPagesSilentlyChunked: 0`, `pagesWithGarbageChunks: 0`); chunk quality filter discarded 4 garbage chunks from another OCR doc. Gemini Vision OCR produced 48 words (vs 7) on the same low-quality page with `lowQuality=false` (Δwords +41, Δdictionary hit +0.299).
7. **RRF was below dense-only at doc level** — pre-tune `retrieval_quality.json`: dense@5 100%, BM25@5 73.21%, RRF@5 98.21%; mismatch query #67 was demoted by a spurious fuzzy BM25 hit (`Muhammad Ali CV`). Dense-first weights (1.8 / 0.08 non-identifier; 1.1 BM25 kept for exact identifiers) raised RRF@5 to 100% (now `rrfOutperformsBestSingleMethod: true`).
8. **Qdrant payload lacked Mongo ids on first indexing** — chunks were upserted before Mongo `_id` assignment, so `payload.mongoId` was empty and the synchronous Mongo cross-check dropped all dense hits during implementation. Fixed by pre-assigning chunk `_id`s and adding natural-key `(docId, docVersion, chunkIndex)` fallback; leakage test: hiddenLeaked 0, deletedLeaked 0, `staleFlagLeakageRatePct: 0`.
9. **Derived/extracted dates were ISO-only in fact answers** — #1 needed “April 18, 2029”; fact lookup now formats expiry dates as `2029-04-18 (April 18, 2029)` and fast-path stem exclusion routes it to fact lookup.

## 3. Fixes applied, in order, with measured impact

Per-fix artifacts: `docs/diagnostics/fix_1.json` … `fix_9.json`.

| # | Fix | Measured impact | Evidence |
|---:|---|---|---|
| 1 | Metadata `openUrl` on all sources | Complete source links 82.22% → 100%; #51 fixed | `fix_1.json`, `baseline.json`, `final.json` |
| 2 | Deterministic rule router + precedence over fast path | Intent 95.77% → 100%; rule coverage 19.72% → 22.54% with 100% accuracy; +2.82 pp hybrid routing on baseline; #11/#58 fixed | `fix_2.json`, `intent_routing_quality*.json` |
| 3 | Multi-route fallback (`fact_question`→`find_documents`) + meaningful-match strengthening + dynamic doc-type guard | `not_found_rate` 7.04% → 5.63%; #64/#67 fixed; pass rate 90.14% → 97.18% (combined with fixes 1–2) | `fix_3.json`, failures list |
| 4 | Verifier reason codes + digit-run entity extraction + partial-answer-with-sources on verifier failure | False reject 0%, false accept 4.17% → 0%; reasons logged (`ungrounded_entity_in_statement` 11, `quote_not_verbatim` 12, `ungrounded_date_in_statement` 1); partial-answer path implemented behind `RAG_VERIFIER_PARTIAL` | `fix_4.json`, `verification_quality.json` |
| 5 | Per-page OCR quality gate (flag + exclude) + OCR normalization (hyphen join, line-break repair, garbage strip) | 1/22 real pages flagged & excluded from chunking; 0 silently chunked; Gemini Vision comparison 3/3 succeeded, Δ+41 words on low-quality page; recommendation: Gemini Vision for scanned pages, tesseract offline fallback | `fix_5.json`, `ocr_quality.json` |
| 6 | Chunk quality filter + `pageNumber`/`sectionTitle`/`sourceQuality` metadata + low-quality page exclusion | 12 golden chunks, 0 garbage, 0 near-duplicates, avg sentence completeness 1.0, avg text-to-garbage 0.952; gate simulation excluded bad page (chunksGood=1, chunksBad=0); 4 garbage chunks discarded in real OCR run | `fix_6.json`, `chunking_quality.json` |
| 7 | Ensemble classification (filename+extension+keywords+optional LLM), confidence threshold → `uncategorized`, cache per `docVersion` | 83.3% deterministic accuracy (10/12), 100% determinism across 3 runs, 2 below-threshold → `uncategorized`; LLM agreement 0.98, LLM conflict still Identity 0.88, low-LLM 0.53 → `uncategorized` | `fix_7.json`, `classification_quality.json` |
| 8 | Dense-first RRF tuning + BM25 excludes `ocr_low_quality` + Qdrant↔Mongo cross-check + always-on English variant | Dense@5 100%, BM25@5 73.21%, RRF@5 98.21% → 100% (`rrfHelps=true`); stale hidden/deleted leakage 0%; English variant present 100% for Urdu/Roman queries (65/71 overall; remaining are greeting/metadata); embedding separation 0.0778, correct-beats-wrong 91.07%, English-closer-than-Urdu rate 0% | `fix_8.json`, `retrieval_quality.json`, `embedding_quality.json`, `english_variant_check.json` |
| 9 | Expiry date human formatting + fast-path stem exclusion | Exact answer accuracy 0% → 50% (1/2; #1 now `answer` containing “April 18, 2029”); pass rate → 98.59% | `fix_9.json`, `final.json` |

Additional diagnostics (Phase 2 scripts): stage outputs saved under `docs/diagnostics/`:

- `ocr_quality.json` — 6 real uploads, 22 pages (3 OCR, 19 text-layer), avg OCR confidence 92, avg alpha ratio 0.853, avg words 227.3, avg dictionary hit 0.225, 1 low-quality page, 0 chunks from low-quality pages.
- `chunking_quality.json`, `embedding_quality.json`, `classification_quality.json`, `intent_routing_quality_baseline.json`, `intent_routing_quality.json`, `retrieval_quality.json`, `verification_quality.json`, `english_variant_check.json`.

## 4. Remaining known limitations & recommended next steps

1. **Online LLM final evaluation not run** — quotas exhausted (429). Re-run §6 command without `RAG_FORCE_OFFLINE_LLM` when quota resets to validate generative answers. Expected residual failure #66 (“not explicitly” phrasing) needs the LLM.
2. **Embedding dense quality is weak alone** — `embedding_quality.json`: dense top-1 doc accuracy 19.64% (correct mean 0.7022 vs wrong 0.6245, separation 0.0778; correct beats wrong 91.07%). Hybrid/dense-first + rerank masks this. Next: evaluate `gemini-embedding-2` online with dual raw+English-normalized chunks for mixed-language docs, or use a stronger multilingual embedding model.
3. **Urdu OCR quality — measured on the real Urdu PDF** (details in §8): `urdu_semantic_search_test.pdf` is a text-layer PDF, but its text layer is stored in visually reversed glyph order (78/86 non-empty lines reversed; common-word hits 16 forward vs 263 reversed) and contains **340 U+FFFD missing glyphs (7.84% of characters)**. Implemented deterministic RTL visual-order repair in `urduTextRepair.js` (integrated into PDF extraction, flags `urdu_rtl_repaired` + `urdu_missing_glyphs`); repaired text raises forward word hits from 16 to 263 and all 4 Urdu pages were accepted/chunked (9 chunks). Tesseract (`eng.traineddata`) cannot read the rendered Urdu pages (0 Urdu chars, confidence 41/34, both rejected `ocr_low_quality`). Gemini Vision (`gemini-3-flash-preview`) transcribed 1,343 and 1,200 Urdu chars on pages 1/3 with 0 missing glyphs and logical order (144/126 forward word hits; quality gate pass). Recommendation: use Gemini Vision OCR as fallback for pages flagged `urdu_missing_glyphs` or `ocr_low_quality`, keeping repaired text-layer extraction + tesseract as offline fallback.
4. **Gemini Vision OCR not integrated** — comparison only. Recommended: for pages failing the OCR gate, try Gemini Vision OCR (48 vs 7 words on low-quality sample) and keep tesseract as offline fallback.
5. **Classification deterministic accuracy 83.3%** — two notes documents fall below threshold and become `uncategorized` without the LLM signal; LLM path improves this (evidence in `thresholdChecks`). Keep `classificationDocVersion` cache and re-evaluate on real samples.
6. **Verifier threshold curve not produced** — verifier is deterministic rule-based; no numeric precision/abstain threshold to sweep. Diagnostic shows 0% false reject / 0% false accept on 36 labeled cases.
7. **Multi-route fallback not triggered in offline final** — `route_fallback_count=0` because `composeGroundedRag`'s documents fallback answered first; implementation is logged (`routeAttempts`, `[Route] source=route_fallback`) and unit-covered, and `not_found_rate` still fell 7.04% → 5.63%.
8. **Pre-existing out-of-scope modifications** — `backend/src/controllers/documentController.js`, `backend/src/routes/documentRoutes.js`, and Flutter files were already modified before this mission and were not changed by it.

## 5. Privacy / security audit of this mission's diff

- `PipelineTrace` stores owner-scoped metadata only (question, intent, stage data, chunk ids/doc names/scores; no document body text). TTL 30 days.
- Trace debug endpoints are behind `protect` + `requireRole('Owner')` and query `{ traceId, userId: req.user.id }` / `{ userId: req.user.id }`; cross-user traces return 404.
- CLI trace lookup has no HTTP exposure; optional `--userId` filters locally.
- Qdrant cross-check enforces `userId`, `hidden:false`, `deleted:false`, `embeddingModel`, `embeddingDim` in Mongo on every dense hit; stale hidden/deleted hits are dropped and counted (0% leakage in `retrieval_quality.json`).
- Hidden/deleted documents remain excluded in BM25 (`hidden:false, deleted:false, sourceQuality != ocr_low_quality`), retrieval, facts, and compose paths; retention test #64 passes (abstains, no hidden content).
- Admin routes (`/api/admin/overview`, `/issues`) were not modified and expose only aggregate counts/issues (no document content).
- Every fallback (Gemini query-understanding/rerank/compose/semantic-metadata, Qdrant upsert/search/delete/set-flags, route fallback) increments a counter in `metricsService` and logs a metadata-only line.

## 6. How to reproduce (Windows PowerShell, from repo root)

```powershell
cd backend

# Install deps once
npm install

# ── Stage diagnostics (no LLM text quota needed except embedding diagnostics) ──
node scripts/diagnostics/ocrQuality.js --gemini-vision --max-files 6 --output "..\docs\diagnostics\ocr_quality.json"
node scripts/diagnostics/chunkingQuality.js --output "..\docs\diagnostics\chunking_quality.json"
node scripts/diagnostics/classificationQuality.js --output "..\docs\diagnostics\classification_quality.json"
node scripts/diagnostics/verificationQuality.js --output "..\docs\diagnostics\verification_quality.json"
node scripts/diagnostics/englishVariantCheck.js

# Embedding/retrieval diagnostics reuse the on-disk embedding cache (avoids burning quota):
$env:RAG_EMBEDDING_MODEL='gemini-embedding-001'  # or gemini-embedding-2
$env:EMBEDDING_DISK_CACHE='../docs/diagnostics/_embedding_cache.json'
node scripts/diagnostics/embeddingQuality.js --output "..\docs\diagnostics\embedding_quality.json"
node scripts/diagnostics/retrievalQuality.js --output "..\docs\diagnostics\retrieval_quality.json"

# ── Comparable pre-fix baseline (deterministic offline; fixes disabled) ──
$env:RAG_EMBEDDING_MODEL='gemini-embedding-001'
$env:EMBEDDING_DISK_CACHE='../docs/diagnostics/_embedding_cache.json'
$env:RAG_FORCE_OFFLINE_LLM='1'
$env:RAG_RULE_ROUTER='0'; $env:RAG_MULTI_ROUTE_FALLBACK='0'; $env:RAG_METADATA_OPENURL='0'
$env:RAG_VERIFIER_PARTIAL='0'; $env:RAG_ENGLISH_VARIANT='0'
$env:RAG_RRF_DENSE_WEIGHT='1.2'; $env:RAG_RRF_BM25_WEIGHT='0.6'
node scripts/evaluateRag.js --verbose --output "..\docs\diagnostics\baseline.json"
Remove-Item Env:RAG_RULE_ROUTER,Env:RAG_MULTI_ROUTE_FALLBACK,Env:RAG_METADATA_OPENURL,Env:RAG_VERIFIER_PARTIAL,Env:RAG_ENGLISH_VARIANT,Env:RAG_RRF_DENSE_WEIGHT,Env:RAG_RRF_BM25_WEIGHT

# ── Final (all fixes on) ──
$env:RAG_FORCE_OFFLINE_LLM='1'   # omit for online LLM evaluation when quota is available
node scripts/evaluateRag.js --verbose --output "..\docs\diagnostics\final.json"

# ── Routing diagnostics against a saved eval ──
node scripts/diagnostics/intentRoutingQuality.js --eval "..\docs\diagnostics\baseline.json" --output "..\docs\diagnostics\intent_routing_quality_baseline.json"
node scripts/diagnostics/intentRoutingQuality.js --eval "..\docs\diagnostics\final.json" --output "..\docs\diagnostics\intent_routing_quality.json"

# ── Trace lookup ──
node scripts/diagnostics/getTrace.js --traceId "<traceId>"
node scripts/diagnostics/getTrace.js --query "passport expire" --limit 5
# HTTP (Owner JWT): GET /api/assistant/debug/traces/:traceId and GET /api/assistant/debug/traces?query=...&limit=10

# ── Regenerate fix deltas + trace samples from JSON outputs ──
node scripts/diagnostics/makeDiagnosticsArtifacts.js

# ── Regression tests added in this mission ──
node --test test/diagnostics-regression.test.js test/chunking.test.js test/scanned-pages-regression.test.js test/query-understanding.test.js test/retrieval-title-match.test.js test/rrf.test.js test/bm25.test.js
```

## 7. Trace samples

`docs/diagnostics/TRACE_SAMPLES/` contains 10 anonymized trace JSON files (golden synthetic data only, no user ids or document body text) + `INDEX.json`:

- Fixed (3): `01_fixed_11_summarize_rule_router.json`, `02_fixed_51_metadata_source_link.json`, `03_fixed_1_expiry_fact_date.json`
- Still failing / residual degraded (3): `04_still_failing_66_conceptual_answer_text.json` (hard assertion failure — requires LLM phrasing “not explicitly”), `05_residual_23_fact_degraded_documents.json`, `06_residual_67_roman_urdu_degraded_documents.json` (pass type assertions but return documents rather than a direct grounded answer in offline mode)
- Passing (4): `07_passed_14_roman_urdu_fact.json`, `08_passed_25_urdu_script_retrieval.json`, `09_passed_64_hidden_note_not_found.json`, `10_passed_52_metadata_count.json`

## 8. Real-document diagnostics (9 files from `Files/`)

### 8.1 Setup & metadata inspection

All 9 PDFs were copied unchanged (originals untouched) into `backend/testdata/real_samples/` with exact filenames. `.gitignore` now ignores `backend/testdata/real_samples/*` (except the existing README), so none of the PDFs are trackable/committable. Derived OCR cache lives in `backend/testdata/real_samples/.extraction_cache/` (also gitignored; local only). Metadata output: `docs/diagnostics/real_samples_metadata.json`.

| File | Size | Pages | Text layer | Extraction mode |
|---|---:|---:|---|---|
| `compiler complete notes .pdf` | 37.9 MB | 78 | watermark-only (`CamScanner`, 12 chars/page) | OCR required |
| `Fatty Acid Oxi 2.pdf` | 3.0 MB | 18 | watermark-only | OCR required |
| `feed cycle.pdf` | 6.9 MB | 15 | watermark-only | OCR required |
| `Glycolipids.pdf` | 14.4 MB | 21 | none | OCR required |
| `HDL, VLDL.pdf` | 3.4 MB | 22 | watermark-only | OCR required |
| `Ketone Bodies.pdf` | 3.4 MB | 23 | watermark-only | OCR required |
| `LDL Cholesterol.pdf` | 3.6 MB | 25 | watermark-only | OCR required |
| `regulation of cholesterol+ complex lipid.pdf` | 8.1 MB | 20 | watermark-only | OCR required |
| `urdu_semantic_search_test.pdf` | 56.8 KB | 4 | substantive (4,330 chars, 2,846 Urdu) | text layer + RTL repair |

Note: `OcrService` strips CamScanner watermark lines before deciding text-layer vs OCR, so all 8 scanned PDFs correctly entered OCR (222 OCR pages, 4 text-layer pages).

### 8.2 OCR & extraction quality (`ocr_quality_v2.json`)

Run: `node scripts/diagnostics/ocrQuality.js --gemini-vision --max-files 20 --output "..\docs\diagnostics\ocr_quality_v2.json"`.
226 pages analysed: **222 OCR + 4 text layer**. Aggregate OCR metrics: avg confidence 59.2, avg alpha ratio 0.842, avg words 57.5, avg dictionary hit 0.128.

- **Low-quality pages flagged & excluded: 106 / 226** (78 compiler + 28 across chemistry/biology docs), reasons: `low_ocr_confidence` 96, `low_dictionary_hit_ratio` 76, `low_alpha_ratio` 1, `high_symbol_garbage_ratio` 1.
- **Low-quality pages silently chunked: 0** (`lowQualityPagesSilentlyChunked: 0`, `pagesWithGarbageChunks: 0`).
- **Chunks created: 132**; chunk quality filter discarded **2** garbage chunks (Fatty Acid Oxi 2).
- **Threshold tuning justified by measured data**: initial thresholds (conf ≥55, dict ≥0.12) flagged 142/222 OCR pages and discarded valid biochemistry pages (raw OCR on Fatty pages 1/2/4 was readable at conf 54–77, 38–75 words, dict 0.067–0.10). Lowered to conf ≥50 and dict ≥0.05; flagged pages dropped **142 → 106** (36 valid pages salvaged, all in chemistry/biology docs), while all 78 handwritten compiler pages remain flagged (conf 37 average, garbage OCR). Golden regression check after the change: 70/71 pass, identical to prior final (`final_regression_after_real_samples.json`).

Gemini Vision comparison (`gemini-3-flash-preview`; 3/3 succeeded): compiler page 1 tesseract 89 words/low-quality/dict 0.092 vs Gemini 90 words/quality-pass/dict 0.198; sampled chemistry/biology page tesseract 139 words/low-quality vs Gemini 23 words/quality-pass (tesseract counted formula noise as words); low-content page tesseract 8 words/low-quality vs Gemini 11 words. Recommendation recorded in JSON: use Gemini Vision OCR for scanned augmentation, keep tesseract as offline fallback.

**`compiler complete notes .pdf` (37 MB, 78 pages):** processed fully without timeout or memory failure (`status Needs Review`, avg confidence 37, 62 pages with low dictionary hit, 0 chunks). Every page was flagged `ocr_low_quality` and excluded — handwritten/diagrammatic notes produce garbage OCR (e.g. page 1 confidence 39), so nothing is silently indexed. The compiler query returns `not_found` for this document because it has 0 indexed chunks.

**`urdu_semantic_search_test.pdf`:** text layer preserved Urdu script but was **character-order reversed per line** (78/86 non-empty lines detected reversed; forward known-word hits 16 vs reversed 263) and contained **340 replacement characters (U+FFFD, 7.84%)**, i.e. tofu/missing glyphs. Implemented `backend/src/services/urduTextRepair.js` (dictionary-driven per-line visual→logical repair with Latin-run restoration and list-number restoration; document-level fallback for short Urdu-only lines). It runs during PDF text-layer extraction; all 4 pages now carry `urdu_rtl_repaired` and `urdu_missing_glyphs`, and repaired forward hits rise to 263. Chunks: 9, all `text_clean`, Urdu script detection 4/4 correct. Engine comparison on rendered pages (`urdu_extraction_diagnostic.json`):

| Page | Tesseract `eng` | Gemini Vision (`gemini-3-flash-preview`) |
|---|---|---|
| 1 | 305 words, 0 Urdu chars, conf 41, rejected `ocr_low_quality` | 1,343 Urdu chars, 347 words, 0 missing glyphs, logical order (144 forward vs 7 reversed hits), quality pass |
| 3 | 266 words, 0 Urdu chars, conf 34, rejected `ocr_low_quality` | 1,200 Urdu chars, 305 words, 0 missing glyphs (126 forward vs 14 reversed hits), quality pass |

Recommendation: keep repaired text-layer extraction (deterministic, no quota) and add Gemini Vision OCR fallback for pages with `urdu_missing_glyphs` / `ocr_low_quality`; `gemini-3.1-flash-lite` produced poor Urdu transcription, `gemini-3-flash-preview` produced clean logical-order Urdu.

### 8.3 Chunking quality on real documents (`chunking_quality_real_samples.json`)

| Metric | Value |
|---|---:|
| Documents processed | 9/9 |
| Total chunks | 132 |
| Garbage chunks kept | 0 |
| Chunks discarded by quality filter | 2 (Fatty Acid Oxi 2) |
| Low-quality pages excluded | 106 |
| Exact duplicate chunks | 0 |
| Near-duplicate chunks (Jaccard ≥0.85) | 1 (LDL Cholesterol), ratio 0.0076 overall |
| Avg sentence completeness | 0.246 (OCR notes are bullet/formula fragments; 0.198–0.421 per doc) |
| Avg text-to-garbage ratio | 0.82 (0.893–0.971 per doc) |
| Metadata: `pageNumber` / `sectionTitle` / `sourceQuality` | 100% / 100% / 100% |

Low-quality page exclusion simulation: bad page excluded, only good-page chunk kept (`chunksGood=1, chunksBad=0`).

### 8.4 Semantic retrieval / assistant queries on real documents (`semantic_query_real_samples.json`)

Tested with `RAG_LLM_MODEL=gemini-3.1-flash-lite`, `RAG_EMBEDDING_MODEL=gemini-embedding-001` (paced to 100 req/min), seeded into a temporary Mongo+Qdrant user and cleaned up afterwards. Counters during queries: `qdrant_fallback_count=0`, `qdrant_mongo_mismatch_count=0`, `ocr_low_quality_page_count=0`, `verifier_reject_count={quote_not_verbatim:1}`, gemini fallbacks `{rerank:3, query_understanding:1, compose:2}`, trace coverage 100%.

| Query | Type | Expected doc | Rank | Citations | Page(s) | Verified | Latency | Fallbacks |
|---|---|---|---:|---:|---|---|---|---:|---|
| `urdu_exact` (Urdu attendance question) | answer | `urdu_semantic_search_test.pdf` | 1 | 1/1 | 1 | yes | 9870 ms | none |
| `urdu_record` (Urdu computer records question) | answer | `urdu_semantic_search_test.pdf` | 1 | 1/1 | 2 | yes | 6102 ms | none |
| `urdu_roman` (Roman Urdu digital education) | answer | `urdu_semantic_search_test.pdf` | 1 | 1/1 | 2 | yes | 16211 ms | none |
| `urdu_english` (English fee/financial) | answer | `urdu_semantic_search_test.pdf` | 1 | 1/1 | 1 | yes | 3172 ms | none |
| `HDL aur VLDL ka difference kya hai?` | compare | `HDL, VLDL.pdf` | 1 | 2/2 | 2, 1 | yes | 3771 ms | none |
| `ketone bodies kya hote hain?` | answer | `Ketone Bodies.pdf` | 1 | 1/1 | 8 | yes | 11979 ms | none |
| `LDL cholesterol ke bare me batao` | summary | `LDL Cholesterol.pdf` | 1 | 1/1 | 1 | yes | 11298 ms | rerank |
| `fatty acid oxidation notes dikhao` | answer | `Fatty Acid Oxi 2.pdf` | 1 | 2/2 | 1, 4 | yes | 10444 ms | none |
| `glycolipids ke bare me batao` | summary | `Glycolipids.pdf` | 1 | 1/1 | 2 | yes | 13207 ms | none |
| regulation of cholesterol + complex lipid notes | answer | `regulation of cholesterol+ complex lipid.pdf` | 1 | 1/1 | 2 | yes | 6808 ms | none |
| `feed cycle notes explain karo` | summary | `feed cycle.pdf` | 1 | 1/1 | 2 | yes | 11206 ms | none |
| `compiler notes me parsing kya hai?` | not_found | `compiler complete notes .pdf` | — | 0/0 | — | yes | 6084 ms | query_understanding, rerank, compose ×2 |

Summary: **expected doc retrieved 11/12 (91.7%), all 12 verified, citations valid 11/12** (only compiler has no sources because 0 chunks), **no `not_found` despite an indexed expected document** (`notFoundDespiteIndexedExpectedDoc: []`); the only `not_found` is the compiler PDF whose 78 pages were all excluded by the quality gate. Average latency 9,179 ms, max 16,211 ms.

Direct fixes driven by these real documents (golden regression 70/71 unchanged; focused tests 25/25 pass):
1. **Urdu RTL repair + missing-glyph flags** in extraction (`urduTextRepair.js`, `scannedPages.js`).
2. **OCR threshold tuning** conf 55→50, dictionary 0.12→0.05 based on measured valid chemistry pages; compiler still excluded.
3. **Chunking stats/empty-text fix**: `createChunks` no longer returns before recording excluded low-quality pages when `doc.text` is empty but pages exist (compiler correctly reports 78 excluded pages / 0 chunks).
4. **Rerank OCR tolerance**: collapse line breaks before quote substring matching; accept verbatim quote (or OCR token coverage ≥0.6, or score-3 OCR relevance with a reason); strict quote grounding still enforced for clean text and final verification.
5. **Verifier quote normalization**: collapse whitespace/bidi marks before verbatim quote check (removes false rejects on line-broken Urdu/OCR quotes).
6. **Compare-router precision**: "difference" alone no longer forces `compare_docs`; requires explicit compare wording or ≥2 detected doc types (fixes "HDL aur VLDL ka difference").
7. **Named-document retrieval supplement + `Needs Review` search**: documents whose filename matches the query with ≥66% coverage (e.g. regulation-of-cholesterol PDF) are added as candidates; `Needs Review` docs with quality-gated chunks remain searchable instead of being silently hidden.
8. **Qdrant↔Mongo cross-check**: `qdrant_mongo_mismatch_count=0` across all real-doc retrievals; no stale-flag leakage.
