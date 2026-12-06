# RAG Contextual Changes

## Implemented in this continuation

- Replaced the legacy line-length chunking with page-aware Unicode chunks, configurable long-chunk limits, page-local offsets, and Unicode keyword tokens.
- Added chunking unit cases for Unicode metadata inheritance and oversized text blocks.
- Routed API reindex and scheduled retries through the shared enrichment-aware index service.
- Added a scheduled retry overlap guard and set documents to `Processing` before shared indexing.
- Removed per-variant swallowed errors from hybrid retrieval, surfaced `retrievalError`, and return a temporary-unavailable assistant message when all variants fail.
- Normalized model-provided search variants to four entries and accepted dynamic `topic_expansion` metadata.
- Added conceptual and multilingual golden query cases and the contextual RAG design note.

## Validation

- `node --test test/chunking.test.js`: 2 passed.
- Full `npm test` was attempted. The default PowerShell npm shim was denied access before launch. Invoking npm through `node.exe` started the suite, but the existing integration suites reported failures and waited on unavailable external services; the run was stopped. No live reprocess or migration command was run.
- `git diff --check` and targeted Node syntax checks passed.

## Known follow-up work

Full acceptance coverage still requires configured services. Review rerank calibration and purpose/concept scoring, complete all route-level lifecycle status handling and replacement behavior, verify enrichment exclusion in every evidence path, finish dynamic multilingual expansion/evaluation, and run integration tests with live services when available. No live evaluation was run.
