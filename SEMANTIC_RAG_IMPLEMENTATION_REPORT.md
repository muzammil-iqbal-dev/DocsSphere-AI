# Semantic Search and RAG Implementation Report

## Architecture traced

DocSphereAI consists of a Flutter client and Express/Mongoose backend. Real client sessions call backend authentication, document upload/listing/lifecycle, semantic search, and Smart Assistant endpoints. Demo entry uses local sample data. `DOCSPHERE_API_BASE_URL` can override the client API URL.

The upload path extracts text through `ocrService`, saves original files and extracted pages/text, then invokes `semanticIndexService`. Semantic metadata is generated with Gemini structured output when available. Page-aware chunks include document context and are embedded; MongoDB stores the searchable text and vectors, while Qdrant may store dense vectors. The default dense provider is Atlas/in-memory; set `RAG_VECTOR_STORE=qdrant` to use Qdrant. Hybrid retrieval combines dense search and BM25 with Reciprocal Rank Fusion. Assistant flow includes query understanding, multiple retrieval variants, reranking, grounded generation, citation verification, and conversation history scoped to the user.

## Root causes and limits

- The legacy `ClassifierService.analyze` is rule/dictionary based. It is still an initial/fallback classification path. Gemini metadata can replace it only when credentials and provider calls succeed; without Gemini, arbitrary contextual classification is not available.
- Metadata previously analyzed only the first 4,000 characters. It now samples five representative windows from across long extracted text (up to approximately 10,000 content characters), retaining short documents intact.
- Local embedding vectors hash tokens and character n-grams. They can help with lexical and typo overlap but do not provide semantic concept inference or Roman Urdu to English translation. Meaning-based multilingual retrieval depends on the configured cloud embedding provider.
- Flutter is connected to core backend operations for real accounts, but some modules (goals/calendar and selected duplicate/contradiction workflows) remain local or partial.

## Changes implemented

- Qdrant writes replacement vectors before MongoDB replaces old chunk versions; obsolete Qdrant cleanup runs last.
- Mongo chunk upsert and cleanup now include owner ID. Qdrant obsolete-version cleanup includes both owner and document IDs.
- Assistant card hydration requires owner ID, and retrieved document groups must resolve to an owner-owned, non-hidden, non-deleted `Ready` document.
- Reprocessing preserves manually confirmed category/type/author/name fields.
- Long-document semantic metadata samples representative sections rather than truncating at the beginning.
- Client API URL supports `DOCSPHERE_API_BASE_URL`; README was corrected to describe the existing connected flows.
- Added unit tests for Qdrant replacement ordering, failure behavior, owner-scoped cleanup, and document section sampling.

## Indexing and migration

Indexing marks documents Processing while it creates metadata, chunks, and embeddings, and sets Ready only after the configured vector persistence succeeds. Reprocessing supports all non-deleted documents or a selected ID/name, re-extracts missing text, increments document version, rebuilds indexes, and attempts preview regeneration. It preserves manual classification. Durable job progress, robust bounded retries, and category-name deduplication are not implemented. Production reprocessing/migration was not run.

## Security

Dense and BM25 retrieval use authenticated user filters. Retrieved documents and assistant cards are checked again against owner and lifecycle fields. Citations are built from retrieved content chunks and verified against source text. Uploaded document text is treated as untrusted prompt data. Replacement cleanup now also scopes by owner.

## Verification

- Offline unit selection: 22 tests passed, 0 failed. Coverage included chunking, source links, Qdrant validation/replacement, embedding safety, query understanding, reranking, BM25, RRF, title matching, and long-document metadata sampling.
- JavaScript syntax checks and `git diff --check` passed for the changed backend files.
- `flutter analyze` and `dart analyze` were attempted but stalled without output and were stopped; Flutter static analysis is therefore unverified.
- The full backend integration suite did not pass in this environment and depends on configured disposable MongoDB (and optional Qdrant/Gemini). The earlier run produced integration failures and was interrupted. Do not treat it as a pass.
- No production database/vector collection was reprocessed, and no retrieval-quality metrics are claimed.

## Remaining work

- Run full integration tests against explicitly configured disposable MongoDB/Qdrant services and resolve any failures.
- Run Flutter analysis/tests in a functioning Flutter SDK environment.
- Validate end-to-end uploads and assistant queries with real Gemini credentials and a labeled multilingual evaluation set.
- Measure Precision@K, Recall@K, MRR, nDCG, groundedness, citation correctness, latency, and provider cost; no scores are available yet.
- Provide category normalization/deduplication, durable reprocessing progress/retries, and complete backend persistence for currently local modules.

## Configuration

- `MONGODB_URI`: MongoDB connection.
- `GEMINI_API_KEY`: semantic metadata, real embeddings, reranking, and answer generation.
- `RAG_VECTOR_STORE=atlas|qdrant`: dense vector provider.
- `QDRANT_URL`, optional `QDRANT_API_KEY`, optional `QDRANT_COLLECTION`: Qdrant configuration.
- `ALLOW_LOCAL_EMBEDDINGS=1`: explicitly permits deterministic local feature vectors outside test mode; these are not equivalent to semantic vectors.
- `RAG_CONFIDENCE_GATE`: optional dense-score gate.
- Flutter `DOCSPHERE_API_BASE_URL`: backend API root ending in `/api`.
