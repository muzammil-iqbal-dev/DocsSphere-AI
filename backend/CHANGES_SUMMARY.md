# Contextual RAG implementation summary

## Numbered requirements and implementation

| Requirement | Files / key functions | Result | Status |
|---|---|---|---|
| 1. Unicode/page-aware chunking | `src/services/chunkingService.js`: `normalizeText`, `extractKeywords`, `createChunks`, `buildEmbeddingText`; `src/config/ragConfig.js`; `test/chunking.test.js` | Unicode normalization and keyword extraction; page-local source offsets; line, sentence, and whitespace splitting; structural block preservation; configurable 600-character target, 800-character long limit, and 60-character overlap; parent metadata added to embedding text. | Done |
| 2. Dynamic document metadata | `src/services/semanticMetadataService.js`: `generateDocumentMetadata`; `src/services/semanticIndexService.js`: `indexDocumentUnsafe`, `indexDocument`; `src/models/Chunk.js` | One metadata request per document indexing operation; saves summary, topics, entities, key terms, concepts, and subject area. Unsupported concepts/entities/terms are filtered. Metadata failure falls back to content-only indexing and clears stale semantic fields. The enrichment record is retrieval-only and is excluded from evidence/citations. | Done |
| 3. Query understanding | `src/services/assistant/queryUnderstanding.js`: `understand`; `test/query-understanding.test.js`; `test/fixtures/golden_queries.json` | Four normalized search variants, dynamic `topic_expansion`, document-scoped context, alternate language and typo-tolerant retrieval signals, Roman Urdu and Urdu-script coverage, and heuristic fallback based on actual library metadata rather than a subject ontology. | Done; live multilingual model behavior not evaluated |
| 4. Hybrid retrieval | `src/services/hybridSearchService.js`; `src/services/bm25Index.js`; `src/services/assistant/retrieval.js`; `src/services/assistant/orchestrator.js` | Dense retrieval plus per-user MiniSearch BM25 and reciprocal-rank fusion; preserves highest dense score; aggregates variant failures and sets `retrievalError` when all fail; assistant returns a temporary-unavailable response; title-only doc-type bypass is gated by dense confidence. | Done |
| 5. Enrichment indexing paths | `src/controllers/documentController.js`; `src/controllers/searchController.js`; `src/services/semanticIndexService.js`; `scripts/reprocessDocuments.js` | Upload, correction/edit, replacement/reprocess, API reindex, scheduled retries, and CLI bulk reprocess use the shared enrichment-aware indexer. Existing chunks are rebuilt by that indexer. | Done; live reprocess intentionally not run |
| 6. Indexing statuses | `src/services/semanticIndexService.js`; `src/controllers/documentController.js`; `src/controllers/searchController.js`; `src/services/indexRetryService.js`; `src/services/indexRetryWorker.js` | Processing before indexing, Ready after complete success, Pending Index after indexing errors, and Failed for file/OCR failures. Retry scheduling has a no-overlap guard and the existing ten-minute schedule. | Done; scheduler not exercised against live services |
| 7. Qdrant safety/indexes | `src/providers/qdrantVectorStore.js`; `src/providers/vectorStoreProvider.js`; `src/providers/embeddingProvider.js`; `scripts/migrateToQdrant.js`; `test/qdrant-validation.test.js`; `test/embedding-safety.test.js` | Validates finite vectors and dimensions; rejects mixed model/dimension spaces; stores model, language, subject area, chunk kind, and dimension payload; creates payload indexes for version/model/kind and handles existing collections. | Done; no live migration run |
| 8. Source links | `src/services/assistant/composer.js`; `lib/services/document_service.dart`; `test/source-links.test.js` | Source response retains `docId`, `name`, `page`, `quote`, and authenticated `/api/documents/:id/file` `openUrl`; only content chunks can provide evidence. Existing Flutter document-open behavior remains compatible. | Done |
| 9. Acceptance tests | `test/chunking.test.js`, `test/query-understanding.test.js`, `test/rerank.test.js`, `test/source-links.test.js`, `test/qdrant-validation.test.js`, `test/embedding-safety.test.js`, `test/fixtures/golden_queries.json` | Added conceptual automata/regular-language, Roman Urdu, Urdu script, negative concept, prompt-injection, ownership/visibility, source URL, reindex, model-unavailable fallback, and mixed embedding coverage. | Done in tests; integration cases requiring Atlas/services could not complete |
| 10–11. Design/evaluation/docs | `docs/CONTEXTUAL_RAG_DESIGN.md`; `scripts/evaluateRag.js`; `test/fixtures/golden_queries.json` | Design doc and conceptual golden cases updated. Evaluation reports concept recall, answer accuracy, and source-link completeness. | Implemented; evaluation not run because Atlas was unreachable and external LLM fetch was unavailable |
| 12. Validation | `backend/package.json`; tests listed above | Targeted unit suites and full test command were run; exact results below. | Partial: integration environment unavailable |
| 13. Change summary | `backend/CHANGES_SUMMARY.md` | This report. | Done |

## API, data, and Flutter impact

- Assistant source objects add/retain `openUrl` while preserving existing source fields and document ID behavior.
- Document records now receive semantic metadata fields and semantic indexing status updates. Chunk payloads carry model/language/subject/chunk-kind metadata; legacy embeddings from a different model or dimension are excluded until reindexed.
- Flutter source opening continues to use the authenticated document flow; no Flutter API break was introduced.
- No status enum values were added. No live data migration or reprocess was run.

## Tests and evaluation

- Full `npm test`: 82 tests reported; 15 passed, 1 failed, 66 cancelled. MongoDB Atlas had no reachable primary (IP whitelist/replica-set selection failure), which prevented integration hooks from completing. The direct LLM metadata request also could not reach its service in the preview run.
- Focused offline suites after the latest test additions: 14 passed, 0 failed, 0 cancelled across chunking, source-link, Qdrant validation, embedding safety, query understanding, BM25, RRF, and reranking. Preview unit suite: 5 passed.
- Conceptual golden cases added: automata study-purpose query; explicit Theory of Automata; Roman Urdu automata; Urdu-script automata; negative marine-biology concept; alternate conceptual query without the exact title; state-transition alternate terminology. Their end-to-end results remain unverified because evaluation requires reachable services.
- Evaluation script was not run. It seeds and deletes temporary database records, so it was not run without a reachable test service. No live reindex, bulk reprocess, or migration command was run.

## Manual PowerShell reindex commands

Run only when you intend to reindex against your configured environment:

```powershell
Set-Location C:\Users\mianm\OneDrive\Desktop\FinalDocSphereAiProject\backend
$documentId = "<DOCUMENT_ID>"
$token = "<AUTH_TOKEN>"
Invoke-RestMethod -Method Post -Uri "http://localhost:5000/api/search/reindex/$documentId" -Headers @{ Authorization = "Bearer $token" }
node .\scripts\reprocessDocuments.js "$documentId"
node .\scripts\reprocessDocuments.js
```

The final command reprocesses the eligible document set; review the script’s filters and configured database before using it.

## Known risks and limitations

- Existing vectors with legacy model/dimension metadata will not be retrieved until deliberately reindexed.
- Full acceptance and conceptual quality are not confirmed against MongoDB Atlas, Qdrant, or a reachable LLM service.
- The model-based semantic reranker has deterministic evidence-quote checks, but its relevance calibration still needs evaluation on a live corpus.
- The bulk reprocess command increments document version as it rebuilds derived indexes; do not run it casually.

## Git state

Current branch: `rag-contextual-fixes`; working tree was clean at the final audit.

```text
c0fba5d Complete contextual RAG enrichment and acceptance coverage
5296c07 Complete contextual chunking and retrieval flow
f050d05 req H-I-J: source links, indexing safety and status
dad4840 req D-I: semantic metadata, Qdrant and retry foundation
32e3eeb req D-F-G: Unicode search, config, retrieval foundation
594d56c req B-C-A: provider, RRF, metadata foundation
e983751 req A: add RRF and BM25 foundation
831b33a Rewritng code for RAG
```

`git diff --stat main...HEAD`:

```text
43 files changed, 1267 insertions(+), 539 deletions(-)
```
