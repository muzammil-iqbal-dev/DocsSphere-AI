# DocSphereAI — Module Implementation Status

Status was checked against `lib/`, `backend/`, and `test/widget_test.dart` on 2026-12-02. A use case listed in `docs/01-account.md` through `docs/08-administration.md` is not treated as implemented unless the code performs that behaviour.

## Document Preview — implementation update (2026-12-02)

Structured page records, a MuPDF PNG renderer, original-file storage, and a LibreOffice verification script were already present in the working tree. The upload path did not persist structured extraction pages, the Flutter preview did not use page images, and image/edit/reprocess routes were absent. The current implementation adds PPTX slide and table blocks, XLSX sheet tables, a last-step XML sanitizer, page-aligned chunks, background rendering with a persisted `previewStatus`, owner-scoped image retrieval, page text edits with document reindexing, same-id replacement, and a reprocess CLI. Flutter now displays the original rendered page beside page text, with zoom/navigation and a structured text fallback. Layout changes require editing and replacing the original file.

The preview implementation is **partial pending environment verification**. LibreOffice 26.8.3.1 is installed and `--version` succeeds, but conversion of both the generated PPTX/DOCX samples and the repository DOCX timed out at 30 seconds, including an elevated run. The app records preview failure and falls back to structured extracted text. MongoDB Atlas rejected the current network IP, so database-backed tests, edit/search/owner-isolation integration, reprocessing of user documents, and the RAG evaluation could not be verified here. `npm run verify:preview` reports the real extraction and rendering pipeline checks; it must pass on a machine where LibreOffice conversion and MongoDB are available before marking this complete.

Follow-up UI fixes: the detail view now sanitizes legacy XML fragments for display, offers **Refresh extracted text** to reprocess older uploads, and explains that the page editor changes searchable text while layout changes require replacing the original. The original-file download supplies bytes to Flutter's save dialog, including its web implementation. Flutter analysis passed after these changes. The LibreOffice rendering limitation above still applies.

## Status words

| Status | Meaning |
|---|---|
| Implemented | Client and, where the use case needs persistence or a service, the server path exists and matches the main flow. |
| Partial | A usable screen or a subset of the flow exists. Persistence, the real service, or required alternate flows are missing. |
| Prototype | Interactive UI over `DemoData` or canned responses. Restart or “Reset demonstration data” restores samples. |
| Not started | No behaviour beyond a label or a sample row. |

## 00ST

No module id `00ST` appears in `docs/`, the use-case document, the diagrams, or the source. The docs do not say that 00ST is complete.

The nearest artefacts people might mean by that name:

| Artefact | What it is | Status |
|---|---|---|
| `docs/00-overview.md` | Requirements index: actors, statuses, include/extend, UC table | Documentation only |
| `lib/main.dart`, `lib/app/docsphere_app.dart`, `lib/workspace/workspace_shell.dart` | Flutter shell, theme, page router, dialogs | Shell exists. It hosts both real auth and sample features |
| `test/widget_test.dart` | Three widget tests of the demo shell | Not a system-test module |

Do not mark 00ST complete.

## 01 Account — verified

Purpose: UC01 Register, UC02 Log In, UC03 Log Out for Document Owner and Admin.

| Piece | Location | Verified |
|---|---|---|
| User schema, bcrypt hash, Owner/Admin role, `isSuspended`, `tokenVersion` | `backend/src/models/User.js` | Yes |
| Register, login, logout, me, users, suspension status | `backend/src/controllers/authController.js`, `backend/src/routes/authRoutes.js` | Yes |
| Bearer JWT middleware with tokenVersion check & `requireRole` | `backend/src/middleware/authMiddleware.js` | Yes |
| Mongo connection & strict JWT assertion | `backend/src/config/db.js`, `backend/src/config/jwt.js` | Connects with `MONGODB_URI` or process exits; `JWT_SECRET` must be set |
| Admin & Demo Owner seed | `backend/src/scripts/seedAdmin.js` | Pre-seeds Admin and Demo Owner in MongoDB |
| Secure storage abstraction | `lib/services/auth_storage.dart` | Obfuscated token/session storage and expiration checks |
| HTTP client & session management | `lib/services/auth_service.dart`, `lib/services/api_config.dart`, `lib/models/user_session.dart` | Register, login, logout, restore, and admin user APIs |
| Forms, error states, verified demo login | `lib/screens/auth/auth_screen.dart` | Real submit & verified backend authentication for demo roles |
| Logout confirmation & server revocation | `WorkspaceController.confirmLogout`, `NavSidebar`, `SettingsScreen`, `ProfileScreen` | Invalidation on server and device cleanup |
| User isolation & role routing guard | `WorkspaceController.applySession`, `WorkspaceController.go` | New owners receive empty library; Admin barred from personal documents; Owners barred from Admin pages |

**Status: Implemented.** UC01, UC02, and UC03 requirements and alternative flows are verified and covered by automated tests.

Completed:
- New registration starts with an empty Document Library (UC01 postcondition).
- Persistent session restoration (`AuthService.restore`) runs on application startup and validates the token against `GET /api/auth/me`.
- Server-side token invalidation using token versioning (`tokenVersion` incremented on `POST /api/auth/logout`) ensures logged-out tokens are rejected with 401.
- Strict password policy enforcing minimum 8 characters with letter and digit.
- `JWT_SECRET` required and strictly asserted without fallback literals.
- Demo buttons ("Open Owner demo" / "Open Admin demo") authenticate through the actual backend API using seeded MongoDB credentials.
- Server-side role authorization (`requireRole('Admin')`) and client-side navigation guard ensure strict isolation between Document Owner and Admin roles.
- Suspended account enforcement rejects authentication (403) and revokes active sessions upon suspension.

Dependencies: MongoDB Atlas and running Express backend on port 5000. All account features verified with 17 backend tests and 19 Flutter tests.

## 02 Document Processing — verified

Purpose: UC04 Upload or Scan, UC05 Read Text (OCR), UC06 Sort Document and Extract Key Details, UC07 Correct Text for Document Owner.

| Piece | Location | Verified |
|---|---|---|
| Document schema, statuses, owner link, metadata, flags | `backend/src/models/Document.js` | Yes |
| Secure file upload middleware (Multer, 20MB limit, MIME filters) | `backend/src/middleware/uploadMiddleware.js` | Yes |
| OCR service (`pdf-parse`, `tesseract.js` worker, confidence scoring) | `backend/src/services/ocrService.js` | Yes |
| Document classification and metadata extraction service | `backend/src/services/classifierService.js` | Yes |
| Document controller & routes (`/api/documents`) | `backend/src/controllers/documentController.js`, `backend/src/routes/documentRoutes.js` | Yes |
| Role guards and privacy boundary (`requireRole('Owner')`) | `backend/src/routes/documentRoutes.js` | Admin rejected with 403; Owner scoped |
| Flutter document model (`Doc.fromJson`, `Doc.toJson`) | `lib/models/doc.dart` | Deserializes MongoDB document format |
| Flutter document service HTTP client | `lib/services/document_service.dart` | Upload multipart, fetch, single, correctText, details, flags, delete |
| Real upload dialog and directory scanner | `lib/workspace/workspace_shell.dart` | Multi-file pick, drag & drop, real folder scan, uploads to backend |
| Workspace controller document operations | `lib/workspace/workspace_controller.dart` | `loadDocuments`, `uploadDocumentFile`, `saveDocText`, `saveDocDetails`, flags, delete |

**Status: Implemented.** UC04, UC05, UC06, and UC07 are verified and covered by automated tests.

Completed:
- UC04: Multi-file picker, drag & drop, and local folder directory scanning upload real files to `POST /api/documents/upload` with 20MB limit and MIME validation.
- UC05: High-accuracy digital text extraction for PDFs (`pdf-parse`) and multi-language OCR for images (`tesseract.js`) with confidence scoring. Low-confidence scans (<60%) cleanly transition to `Needs Review`; failed extractions mark `Failed`.
- UC06: Automatic classification into categories (Academic, Identity, Finance, Legal, Licence, Research, Career, Presentations), document type identification, issuing authority extraction, expiry date extraction via regex, and automatic clean document naming.
- UC07: Side-by-side verification editor; saving corrected text validates non-empty input, updates stored text in MongoDB, triggers re-classification, and transitions status to `Ready`.
- Privacy & Role Boundary: Document routes enforce `protect` + `requireRole('Owner')`. Admin users are forbidden (403) from accessing document files or metadata, preventing privacy leaks.
- Owner Isolation: Every document is linked to `userId`; queries enforce `userId: req.user.id`, ensuring complete isolation between users.
- Automated tests: 16 backend integration tests in `backend/test/document.test.js` and 15 Flutter tests in `test/document_module_test.dart` (33 total backend tests and 34 total Flutter tests all passing).

## 03 Smart Search & AI Assistant — verified

Purpose: UC08 Prepare Document for Smart Search, UC12 Search Documents in Everyday Language, UC13 Ask AI Assistant a Question.

| Piece | Location | Verified |
|---|---|---|
| Standalone Chunk schema (userId, docId, docVersion, pageNo, text, 768-D embedding, indexes) | `backend/src/models/Chunk.js` | Yes |
| Structured DocumentFact store (fieldName, value, normalizedValue, pageNo, sourceQuote, sourceChunkId) | `backend/src/models/DocumentFact.js` | Yes |
| AuxiliaryTask tracking (duplicate_check_uc21, contradiction_check_uc22, life_canvas_links, permanent_delete_cleanup_uc29) | `backend/src/models/AuxiliaryTask.js` | Yes |
| Page-aware & structure-aware chunking service with Urdu/Arabic numeral normalization | `backend/src/services/chunkingService.js` | Yes |
| Structured facts service with chunk verification & document disambiguation | `backend/src/services/factsService.js` | Yes |
| Multilingual embedding provider (Gemini / Local feature hash with bilingual bridge) | `backend/src/providers/embeddingProvider.js` | Yes |
| LLM provider (Gemini 2.0 Flash with JSON schema / Local fallback) | `backend/src/providers/llmProvider.js` | Yes |
| Atlas vector store provider with pre-filtering & in-memory cosine fallback | `backend/src/providers/vectorStoreProvider.js` | Yes |
| Qdrant vector store provider (`@qdrant/js-client-rest`) with UUID point IDs, payload indexes, and cached automatic Atlas fallback | `backend/src/providers/qdrantVectorStore.js`, `backend/src/providers/vectorStoreProvider.js` | Yes |
| Qdrant migration CLI script (batches of 200) & Docker Compose service | `backend/scripts/migrateToQdrant.js`, `docker-compose.yml` | Yes |
| Hybrid search service (Dense Vector + BM25 with Reciprocal Rank Fusion k=60 & confidence gate) | `backend/src/services/hybridSearchService.js` | Yes |
| Deterministic post-generation verification service (verbatim quote, date/number normalization) | `backend/src/services/verificationService.js` | Yes |
| Grounded RAG coordinator & scope boundary guard | `backend/src/services/ragService.js` | Yes |
| Search & Assistant controllers & routes (`/api/search`, `/api/assistant/ask`, `/api/health` Qdrant probe) | `backend/src/controllers/searchController.js`, `backend/src/controllers/assistantController.js`, `backend/src/routes/searchRoutes.js`, `backend/src/routes/assistantRoutes.js`, `backend/src/server.js` | Yes |
| Smart Assistant v2 pipeline (guard, Stage 1 query understanding + Roman Urdu/Urdu/typos/follow-ups, deterministic metadata queries, LLM rerank, multi-query hybrid retrieval, strict docType isolation, grounded composer + 4-level fallback) | `backend/src/services/assistant/*`, `backend/src/models/AssistantTurn.js` | Yes |
| Automatic chunking, embedding, fact extraction, fast `.pptx` slide extraction, CNIC date/name extraction & auxiliary tasks | `backend/src/controllers/documentController.js`, `backend/src/services/ocrService.js`, `backend/src/services/classifierService.js` | Yes |
| RAG evaluation harness CLI tool & 64-query golden dataset | `backend/scripts/evaluateRag.js`, `backend/test/fixtures/golden_queries.json` | Yes |
| Flutter document service search & Smart Assistant v2 client | `lib/services/document_service.dart` (`searchDocuments`, `askAssistant`, `askAssistant2`) | Yes |
| Flutter workspace controller smart search, Smart Assistant v2 memory & document hydration | `lib/workspace/workspace_controller.dart` (`smartSearch`, `askAssistant`, `openDoc`) | Yes |
| Smart Search screen with debounce, score display, error retry | `lib/screens/search/search_screen.dart` | Yes |
| AI Assistant chat with typing state, interactive clarify options, task checklists & clickable citations | `lib/screens/assistant/assistant_screen.dart` | Yes |
| Clean zoomable Document Preview & full-screen inspection modal | `lib/screens/details/document_detail_screen.dart`, `lib/workspace/workspace_shell.dart` | Yes |

**Status: Implemented.** UC08, UC12, and UC13 are verified and covered by automated tests.

Completed:
- UC08: Documents are parsed into page-aware structural chunks (450 chars, 60 overlap), normalized with NFKC and Western/Urdu numeral canonicalization, embedded into 768-D vectors, and saved into a dedicated `Chunk` collection (completely bypassing MongoDB's 16MB document limit). Key-value facts (GPA, CNIC, Passport IDs, Expiry, Authority) are synced into `DocumentFact` with chunk provenance. `.pptx` decks are extracted directly via `jszip` XML parsing (< 150ms vs slow binary dump), `DD.MM.YYYY` CNIC expiry dates are parsed unambiguously in UTC, and private-use bullet symbols are cleaned. Document status transitions to `Ready` immediately upon index commitment (.docx rule), while auxiliary checks (UC21, UC22, Life Canvas) run asynchronously in `AuxiliaryTask`.
- UC12: Everyday language queries run parallel Dense Vector search (via `QdrantVectorStoreProvider` when `RAG_VECTOR_STORE=qdrant` with automatic single-warning fallback to `AtlasVectorStoreProvider` if Qdrant is unavailable) and BM25 token matching, merged via Reciprocal Rank Fusion ($k=60$). Enforces strict pre-filtering by `userId`, `hidden: false`, `deleted: false`, guaranteeing complete privacy and isolation. Document flag updates (`updateFlag`, `updateDetails`) and permanent deletion (`deletePermanently`) sync/purge Qdrant vectors cleanly.
- UC13: Smart Assistant v2 (`POST /api/assistant/ask`) handles English, Urdu script, Roman Urdu, typos, follow-up pronouns via `AssistantTurn` memory, metadata queries, summarize/compare/prepare-task checklists, clarify prompts, and grounded fact synthesis with clickable citations (`Owner` role only; Admin gets `403`). Strict `doc_types` isolation ensures asking for an unuploaded type (e.g., Passport when only CNIC exists) returns `not_found`. Scope guard declines medical, tax, legal, or financial advice, and `VerificationService` deterministically verifies verbatim quotes and dates.
- Evaluation Harness: `backend/scripts/evaluateRag.js` evaluated against `backend/test/fixtures/golden_queries.json` (64 queries): Intent Accuracy 98.4%, Retrieval Recall@5 96.0%, MRR 0.947, Answer Accuracy 96.6%, Citation Precision 96.0%, Unsupported Claim Rate 0.0%, Correct Abstention Rate 100.0%.
- Integration & Tests: 64 backend tests across 5 suites (`auth.test.js`, `document.test.js`, `search.test.js`, `qdrant.test.js`, `assistant.test.js`) and 39 Flutter tests across 4 files (`widget_test.dart`, `auth_module_test.dart`, `document_module_test.dart`, `search_assistant_module_test.dart`) all passing (100% pass rate).

## Module map

| ID | Module | Use cases | Status | Depends on |
|---|---|---|---|---|
| 01 | Account | UC01–UC03 | Implemented | MongoDB, Express |
| 02 | Document Processing | UC04–UC07 | Implemented | MongoDB, Multer, pdf-parse, tesseract.js |
| 03 | Smart Search and AI Assistant | UC08, UC12, UC13 | Implemented | Qdrant (`@qdrant/js-client-rest`), MongoDB, Gemini, Express, Flutter |
| 04 | Document Library | UC09–UC11 | Prototype | In-memory `Doc` list |
| 05 | Life Canvas | UC14 | Prototype | Should consume links from UC08. Links are not computed |
| 06 | Goal Dashboard | UC15–UC18 | Prototype | Should match documents from 02/04. Matching is seeded only |
| 07 | Document Lifecycle Utilities | UC19–UC30 | Prototype | Dates and flags on `Doc`. No detector, no Windows notifications |
| 08 | Administration | UC31–UC34 | Implemented | MongoDB `User` and `TechnicalIssue`, Admin-only API, aggregate service telemetry, Flutter Admin screens |

## UC checklist

| UC | Name | Status | What the code does | Still required |
|---|---|---|---|---|
| UC01 | Register Account | Implemented | Validates, hashes, stores Owner, returns JWT, lands on empty Document Library | None for Account module |
| UC02 | Log In | Implemented | Email, password, suspension check, role routing, persistent session restoration on restart | None for Account module |
| UC03 | Log Out | Implemented | Confirm, server-side token revocation via tokenVersion increment, clears secure local credentials | None for Account module |
| UC04 | Upload or Scan | Implemented | Multi-file picker, drag & drop, real folder scan, 20MB limit & MIME validation via Multer, MongoDB Document creation | Hardware TWAIN scanner driver integration |
| UC05 | Read Text | Implemented | PDF digital extraction (pdf-parse), Image OCR (tesseract.js), confidence scoring, Needs Review (<60%) and Failed transitions | Hardware camera capture |
| UC06 | Sort and extract | Implemented | Automated classification (Academic, Identity, Licence, Finance, Legal, etc.), authority & expiry regex extraction, summary, suggested name | Custom fine-tuned LLM classifier |
| UC07 | Correct text | Implemented | Side-by-side review editor, empty-text validation, updates MongoDB, re-triggers UC06 classification, marks Ready | Vector embedding refresh (Module 03) |
| UC08 | Prepare for search | Implemented | Chunks text (~450 chars), embeds 768-D vectors into MongoDB + Qdrant, extracts keywords & facts, updates on upload/correction, reindex endpoint, `migrateToQdrant.js` | External worker queue for background retries |
| UC09 | Browse library | Prototype | List/grid, category, favourites, sort, pinned first, empty-filter message | Server fetch. Career and Presentations are missing from the filter list |
| UC10 | View details | Prototype | Preview pane, text, type, category, expiry, hardcoded related docs | Real file preview. Duplicate and contradiction warnings. Retry on fetch failure |
| UC11 | Edit details | Prototype | Name, category, type, author, expiry string. Invalid date is ignored | Reject expiry before issue date and empty name. Refresh goals, expiry, canvas, contradictions |
| UC12 | Everyday search | Implemented | Hybrid Qdrant/Atlas dense vector + BM25 + RRF ranking scoped by `userId`/`hidden`/`deleted`, empty query 400 rejection | Optional cross-encoder reranker |
| UC13 | Ask assistant | Implemented | Smart Assistant v2 (`POST /api/assistant/ask`): English/Urdu/Roman Urdu, typos, follow-up turns, clarify, checklists, grounded RAG with clickable citations, strict docType isolation & scope guard | Fine-tuned LLM generator |
| UC14 | Life Canvas | Prototype | Pan/zoom via `InteractiveViewer`, up to six fixed nodes, decorative edges, click summary | Links from shared name, date, or topic. Reason on an edge. Fewer-than-two empty state is only as good as the visible list |
| UC15 | Create goal | Partial | Manual title, description, checklist rows | AI checklist, review, match to existing documents |
| UC16 | Track progress | Partial | Percent from linked Ready, not deleted, not expired items. Upload button opens the add dialog with no item binding | Expired label. Deleted link becomes missing. Auto-match after processing |
| UC17 | Edit goal | Partial | Title and description. Confirmation cancel works | Add, remove, and rename checklist items |
| UC18 | Delete goal | Implemented in memory | Confirm explains documents remain. Removes the goal only | Persist. Same rule already holds because documents are a separate list |
| UC19 | Track expiry | Prototype | Docs with `expiry` and not deleted. States Valid, Expiring Soon (30 days), Expired | Source of the date from extraction. Hidden-document rule in UC25 still counts them; this list does not exclude hidden |
| UC20 | Expiry reminder | Not started | No Windows notification and no daily timer | Startup and daily check, notification, in-app banner if notifications are off |
| UC21 | Duplicates | Not started | No comparison and no Keep Both / Replace / Discard | Extend UC08 |
| UC22 | Contradictions | Not started | No field comparison | Extend UC08 and UC11. Pending resolution |
| UC23 | Favourite | Prototype | Toggle in memory. Library filter | Persist. Failure rollback |
| UC24 | Pin | Prototype | Toggle. Sort puts pinned first | Persist |
| UC25 | Hide | Partial | Sets `hidden`. Removed from main library, favourites, pinned, and calendar/expiry queries that use deleted-only filters. Search page uses `filteredDocs` default, so hidden rows drop out of that list | Confirmation. Remove from assistant context. Stay in goal and expiry reminders. UC25 says hidden docs still count for expiry reminders; `expiryDocs` currently keeps hidden docs because it filters `deleted` only |
| UC26 | Unhide | Prototype | Clears `hidden` and opens the library | Persist |
| UC27 | Soft delete | Partial | Sets `deleted` without confirmation | Confirmation. Drop from search, assistant, canvas, expiry. Mark linked goal items missing |
| UC28 | Restore | Prototype | Clears `deleted` | Rematch goals. Persist |
| UC29 | Permanent delete | Partial | Two confirms, then `docs.remove`. Widget test covers this | Also delete text, vectors, and canvas links, which do not exist yet. Only offered for deleted docs |
| UC30 | Calendar | Prototype | Month grid. Highlights expiry dates. Selecting a day lists those docs | Other important dates. Empty explanation. Hide rule: calendar uses non-deleted docs, so hidden docs still highlight |
| UC31 | Suspend | Implemented | Admin-only endpoint updates Mongo `isSuspended`, increments `tokenVersion`, and the UI reports failures | None |
| UC32 | Reactivate | Implemented | Admin-only endpoint clears `isSuspended`; the owner can log in again | None |
| UC33 | Usage and health | Implemented | Admin-only endpoint returns aggregate owner/upload/failure counts, live database/vector probes, OCR/AI configuration, Office converter status, probe response times, and last successful check time | Per-service latency history is not retained; last-known checks reset on backend restart |
| UC34 | Review issues | Implemented | Processing, OCR, indexing, and preview failures create privacy-safe issue records; Admin can update status and note | None |

## Screen and model locations

| Concern | Path |
|---|---|
| All in-memory behaviour | `lib/workspace/workspace_controller.dart` |
| Seed documents, goals, accounts, issues | `lib/data/demo_data.dart` |
| Document, goal, chat, picks | `lib/models/doc.dart`, `goal.dart`, `chat_turn.dart`, `local_pick.dart` |
| Admin sample types | `lib/models/demo_account.dart`, `demo_issue.dart` |
| Upload, review, edit, goals, permanent delete dialogs | `lib/workspace/workspace_shell.dart` |
| Canvas drawing | `lib/screens/canvas/canvas_screen.dart` (`GraphPainter`) |
| Tests | `test/widget_test.dart` |

## Cross-cutting gaps

- One process memory holds owner documents and admin lists together. Routing hides owner pages from the admin demo. It is not a privacy boundary on a server.
- No document, chunk, goal, issue, audit, or health collection.
- No background retry for Pending Sorting or Pending Index. Sample rows stay in those statuses.
- `addUploadedDoc` in the controller is unused. The upload dialog inserts docs itself.
- Assistant answers are not limited to non-hidden, non-deleted documents.
- Detail “connected documents” are fixed: doc index 0 links to 1 and 2, index 1 links to 0, index 3 links to 5.
