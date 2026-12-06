# Contextual RAG Design

## Indexing

Documents are split page by page, retaining heading and table-row line boundaries. Chunk sizing comes from `ragConfig.chunking`: a target of at least 500 characters and a configured long-chunk ceiling (800 by default), with a 50–100 character overlap. Chunk offsets are local to their page. Unicode letter and number tokens are extracted for keyword matching.

The shared semantic indexer makes one document-level metadata request for summary, topics, entities, key terms, concepts, and subject area. Metadata failure degrades to indexing content chunks without enrichment. Enrichment chunks are marked `chunkKind: enrichment` and are intended only to improve retrieval; they must never be passed to answer verification or citation generation. Content chunk text remains the evidence source.

All indexing entry points should call `semanticIndexService.indexDocument`. It owns status completion and metadata enrichment. Index failures remain retryable as `Pending Index`; `Ready` is written only after the vector and fact writes succeed. A scheduled retry scans up to 20 pending documents every ten minutes and uses a process-local guard to prevent overlapping runs.

## Query and retrieval

Query understanding accepts English, Urdu script, Roman Urdu, mixed-language input, and misspellings. The model may return exactly four search variants and dynamic topic/purpose expansions; heuristic understanding remains the offline fallback. Retrieval uses dense and BM25 results merged with reciprocal-rank fusion. Partial variant failures are recorded; if all retrieval variants fail, the assistant returns a temporary-unavailable response with `retrievalError: true`.

Document metadata and content can support relevance ranking. Only content chunks with verified text can support quotes or factual claims. The source link format uses the authenticated document file endpoint and includes document ID, name, page, and quote.

## Evaluation

Golden-query and acceptance tests should cover conceptual retrieval (Theory of Automata vs. Regular Expressions), English/Urdu/Roman Urdu, negative concepts, ownership and hidden/deleted filtering, prompt injection, file links, reindexing, embedding-mode mismatch, and LLM outage behavior. Live evaluation requires configured database, vector store, embedding, and LLM services; no live reprocess or migration is part of local validation.
