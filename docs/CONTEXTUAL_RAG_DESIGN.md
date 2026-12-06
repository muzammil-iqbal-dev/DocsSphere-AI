# Contextual RAG Design

## Indexing

Documents are split page by page, retaining heading and table-row line boundaries. Chunk sizing comes from `ragConfig.chunking`: a 600-character target and an 800-character ceiling by default, with a 60-character overlap. Oversized lines split at sentence and whitespace boundaries. Chunk offsets are local to each page and point back to the original page text. Unicode letter and number tokens are extracted for keyword matching.

The shared semantic indexer makes one document-level metadata request for summary, topics, entities, key terms, concepts, and subject area. Content chunks inherit only `subjectArea` and `topics`; summaries and concepts stay on the document and are supplied as temporary embedding context. Metadata failure clears stale semantic metadata and degrades to content-only indexing. Optional enrichment chunks are marked `chunkKind: enrichment` and are retrieval-only; facts, snippets, quotes, verification, and citations use content chunks only.

All indexing entry points should call `semanticIndexService.indexDocument`. It owns status completion and metadata enrichment. Index failures remain retryable as `Pending Index`; `Ready` is written only after the vector and fact writes succeed. A scheduled retry scans up to 20 pending documents every ten minutes and uses a process-local guard to prevent overlapping runs.

## Query and retrieval

Query understanding uses the authenticated user's active document metadata as untrusted context for dynamic synonyms, abbreviations, broader/narrower terms, language variants, and topic/purpose expansion. It accepts English, Urdu script, Roman Urdu, mixed-language input, and misspellings. Model and heuristic paths expose four search variants. Retrieval uses dense embeddings plus per-user MiniSearch BM25 (Unicode tokenization, fuzzy/prefix matching, 60-second cache) merged with reciprocal-rank fusion. Dense results are filtered by the active embedding model and dimension. Partial variant failures are recorded; if all variants fail, the assistant returns a temporary-unavailable response with `retrievalError: true`.

Document summary, subject area, topics, concepts, and a 500-character content excerpt inform reranking. Relevance at score 2 or 3 requires a short reason and an exact quote verified against a content chunk. Conceptual matches are allowed without direct phrase overlap, but the final answer must label inference and state when the excerpt does not explicitly name the broader concept. The confidence gate does not bypass on title/doc-type matching below 0.15 of its threshold. Only content chunks with verified text can support quotes or factual claims. The source link format uses the authenticated `/api/documents/:id/file` endpoint and includes document ID, name, page, quote, and `openUrl`.

## Evaluation

Golden queries and the evaluation harness cover conceptual retrieval, cross-language queries, negative concepts, and report recall, MRR, answer accuracy, citation precision, unsupported claims, abstention, latency, and source-link completeness. Offline unit coverage checks Unicode chunk offsets and limits, Unicode BM25 tokenization, primary-model retry, Qdrant vector validation and existing collections, dynamic heuristic expansion, RRF score merging, and source-link/evidence filtering. Full acceptance evaluation requires configured database, vector store, embedding, and LLM services; no live reprocess or migration was run.
