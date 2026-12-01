# DocSphereAI — Master Context

Read this file first. It is the single source of truth for what DocSphereAI is, how it is supposed to work, and what the repository actually contains. Detail lives in the companion docs; do not re-derive the project from scratch.

| Companion | Use it for |
|---|---|
| `docs/MODULE_IMPLEMENTATION_STATUS.md` | Per-module and per-use-case implementation status |
| `docs/ARCHITECTURE_AND_WORKFLOWS.md` | Runtime architecture, class model, workflows |
| `docs/DFA_REVIEW.md` | Document-status state machine review |

Verified 2026-11-09 (Account module). Updated 2026-11-28: Module 03 (Smart Search + AI Assistant) RAG pipeline fully implemented.

## Source authority

When sources disagree, prefer this order and record the conflict. Do not silently pick one.

| Rank | Source | What it governs |
|---|---|---|
| 1 | `Final_UseCases_Document_Windows.docx` | Windows product behaviour. UC01–UC34. Same content as `docs/00-overview.md` through `docs/08-administration.md`. |
| 2 | `SequenceDiagram.drawio` | Owner execution order for UC01–UC30. No Admin lifelines. |
| 3 | `UseCaseDiagram.drawio` | Actors and include/extend. Incomplete versus the written relationships. |
| 4 | `ClassDiagram.drawio` | Intended domain model. Not implemented as classes. Several enums disagree with the use cases. |
| 5 | `lib/` and `backend/` | What runs today. |
| 6 | `README.md` | Older prototype note. Stale where it says the UI is not wired to a backend. |

No non-functional-requirements section, technology stack, or DFA diagram exists inside the use-case document. Names such as FastAPI, Qdrant, Tesseract, EasyOCR, and LangChain appear only in `README.md`, sample document text, and hardcoded Admin health labels. The running backend is Express + Mongoose + JWT + bcrypt, not FastAPI.

There is no module, file, or heading named **00ST**. Do not treat 00ST as a completed module. The numbered docs are requirements, not a completion log. The only backend-backed module is **01 Account**.

## What the product is

DocSphereAI (“Your Second Brain”) is a Windows desktop application for a Document Owner, mainly a researcher or student. It is meant to take personal documents (scan, file, drag-and-drop, Google Drive, Google Photos, or a watched local folder), read the text, classify them, extract key details, make them searchable in everyday language, answer questions only from that owner’s documents, and show how documents connect on a Life Canvas. Goals turn a life task into a document checklist. Expiry, calendar, duplicates, and contradictions are tracked. An Admin, created in advance, suspends accounts and reviews service health and technical issues, and must never see another person’s document text or files.

Out of the written scope: document translation, smart-folder recommendations, and legal, medical, tax, or financial advice. UC13 must refuse those advice requests and only return information found in the owner’s documents.

## Actors

```mermaid
flowchart LR
  Owner["Document Owner"]
  Admin["Admin<br/>pre-seeded, no Sign Up"]
  System["System<br/>background, not an actor"]
  Owner --> App["DocSphereAI boundary"]
  Admin --> App
  System --> App
```

| Actor | May | Must not |
|---|---|---|
| Document Owner | UC01–UC30 except Admin-only cases. UC02 and UC03 are shared. | See other owners’ documents. |
| Admin | UC02, UC03, UC31–UC34. | Read document text, file names, or personal document details. UC33 is aggregate counts and service status only. |
| System | OCR, classification, indexing, expiry, duplicate, and contradiction checks. Shown as system response, not as an actor. | — |

## Module graph

Eight requirement modules. Arrows are required behaviour from the use-case document, not proof of code.

```mermaid
flowchart TD
  M01["01 Account<br/>UC01-UC03"]
  M02["02 Document Processing<br/>UC04-UC07"]
  M03["03 Smart Search and AI Assistant<br/>UC08 UC12 UC13"]
  M04["04 Document Library<br/>UC09-UC11"]
  M05["05 Life Canvas<br/>UC14"]
  M06["06 Goal Dashboard<br/>UC15-UC18"]
  M07["07 Document Lifecycle Utilities<br/>UC19-UC30 except library edits"]
  M08["08 Administration<br/>UC31-UC34"]

  M01 --> M04
  M02 -->|"include UC05 UC06"| M02
  M02 -->|"UC06 includes UC08"| M03
  M03 -->|"links, then may extend"| M05
  M03 -->|"update checklists"| M06
  M03 -->|"UC08 extends to UC21 UC22"| M07
  M04 -->|"UC10 extended by edit favourite pin hide delete"| M07
  M04 -->|"UC11 also extends to UC22"| M07
  M06 -->|"missing item opens UC04"| M02
  M07 -->|"open document"| M04
  M08 -->|"suspend blocks UC02"| M01
```

Include and extend that the written spec requires:

| Kind | From | To |
|---|---|---|
| include | UC04 Upload or Scan | UC05 Read Text, UC06 Sort |
| include | UC06 Sort | UC08 Prepare for Search |
| include | UC07 Correct Text | UC06 Sort |
| extend | UC07 | UC05 |
| extend | UC21 Duplicates | UC08 |
| extend | UC22 Contradictions | UC08 and UC11 |
| extend | UC10 View Details | UC09 Browse |
| extend | UC11, UC23, UC24, UC25, UC27 | UC10 |

Navigation that is explicit and not include/extend: UC12, UC13, UC14, UC19, UC20, and UC30 open UC10 when a document is chosen. UC16 can start UC04 for a missing checklist item.

`UseCaseDiagram.drawio` draws UC04→UC05, UC04→UC06, UC06→UC08, UC10→UC09, and UC11/UC23/UC24/UC25/UC27→UC10. It draws UC07→UC05 twice and does not draw UC07→UC06, UC21→UC08, or UC22→UC08/UC11. UC16 exists on the diagram. `SequenceDiagram.drawio` covers owner sections A–G (UC01–UC30) and only mentions Admin as the suspended-login guard. UC31–UC34 are not sequenced.

## Runtime shape today

```mermaid
flowchart LR
  UI["Flutter Windows UI<br/>lib/"]
  Mem["WorkspaceController<br/>user docs & state"]
  Auth["AuthService<br/>HTTP + auth_storage"]
  DocSvc["DocumentService<br/>HTTP + multipart"]
  API["Express :5000<br/>backend/src/server.js"]
  DB["MongoDB<br/>User & Document collections"]
  Storage["Local Disk<br/>backend/uploads/"]

  UI --> Mem
  UI --> Auth
  UI --> DocSvc
  Auth --> API
  DocSvc --> API
  API --> DB
  API --> Storage
```

After a real login, new users receive an empty Document Library (UC01 post-condition). Documents are loaded via `DocumentService.fetchDocuments()` and stored in the MongoDB `Document` collection. Uploading files processes them via OCR (`pdf-parse` / `tesseract.js`), runs rule-based classification into categories, and extracts authority, expiry dates, and summaries. Text correction (UC07) updates the MongoDB document, re-runs classification, and refreshes the Flutter workspace. Search preparation (UC08) chunks document text and extracts Porter-stemmed keywords for search indexing. Everyday search (UC12) provides multi-signal semantic ranking across user documents. The AI Assistant (UC13) delivers grounded answers strictly from verified documents with source citations and safety scope guards.

Screens, all routed by a string in `WorkspaceController.page`:

| Owner page | Screen |
|---|---|
| Home | `lib/screens/home/home_screen.dart` |
| Document Library, Favourites, Pinned, Hidden, Deleted | `lib/screens/library/library_screen.dart` |
| Document Details | `lib/screens/details/document_detail_screen.dart` |
| Smart Search | `lib/screens/search/search_screen.dart` |
| AI Assistant | `lib/screens/assistant/assistant_screen.dart` |
| Life Canvas | `lib/screens/canvas/canvas_screen.dart` |
| Goal Dashboard | `lib/screens/goals/goals_screen.dart` |
| Calendar | `lib/screens/calendar/calendar_screen.dart` |
| Expiry Tracking | `lib/screens/expiry/expiry_screen.dart` |
| Settings, Profile | `lib/screens/settings/settings_screen.dart`, `profile_screen.dart` |
| Auth gate | `lib/screens/auth/auth_screen.dart` |

| Admin page | Screen |
|---|---|
| Admin Overview | `lib/screens/admin/admin_overview_screen.dart` |
| Manage Accounts | `lib/screens/admin/accounts_screen.dart` |
| Reported Issues | `lib/screens/admin/issues_screen.dart` |
| Usage and Service Health | `lib/screens/admin/health_screen.dart` |

Admin navigation is a separate list. `WorkspaceController.go` rejects owner destinations while `admin` is true. That isolation is in-memory UI routing. Admin account rows are `DemoAccount` records, not MongoDB users. Health tiles are fixed strings (`FastAPI`, `Tesseract / EasyOCR`, `LangChain`, `qdrant-server:6333`, `mongodb:27017`) with status `Ready`. They are not live probes. `GET /api/health` only reports the Express process.

## Document statuses

Use these words from `docs/00-overview.md` in product behaviour. Do not replace them with the class-diagram enum.

| Status | Meaning |
|---|---|
| Processing | File saved; text is being read, sorted, and prepared for search. |
| Needs Review | Text unreliable. Owner must correct it (UC07). |
| Pending Sorting | AI unavailable. Automatic retry. |
| Pending Index | Embedding or index failed. Automatic retry. |
| Failed | File could not be opened. Retry or upload again. |
| Ready | Sorted, saved, searchable. |
| Hidden / Deleted | Removed from the main library. In code these are booleans, not replacements of `Doc.status`. |

`ClassDiagram.drawio` `ProcessingStatus` is a different set: `UPLOADED`, `EXTRACTED`, `CLASSIFIED`, `INDEXED`, `FAILED`. That enum is not used in code. See `docs/DFA_REVIEW.md`.

Code fields on `Doc`: `name`, `category`, `type`, `status`, `added`, `expiry`, `text`, `summary`, `author`, `favorite`, `pinned`, `hidden`, `deleted`, `id`. `effectiveStatus` shows Deleted, else Hidden, else `status`.

UI category filter list: Academic, Research, Identity, Finance, Legal, Licence, Other. Sample docs also use Career and Presentations, so those two never match a category chip.

## Intended pipeline

```mermaid
flowchart TD
  A["UC04 add file"] --> B["UC05 OCR"]
  B -->|unreadable| F["Failed"]
  B -->|low confidence| R["Needs Review"]
  B -->|text stored| C["UC06 classify and extract"]
  R --> G["UC07 correct text"]
  G --> C
  C -->|AI down| P["Pending Sorting"]
  P -->|scheduled retry| C
  C -->|accepted or skipped review| D["UC08 chunk embed index link"]
  D -->|index down| I["Pending Index"]
  I -->|retry| D
  D --> Q["Ready"]
  D -.-> Dup["UC21 duplicate decision"]
  D -.-> Con["UC22 contradiction warning"]
  Q --> Lib["UC09-UC11 library"]
  Q --> Sea["UC12 search"]
  Q --> Ask["UC13 assistant"]
  Q --> Map["UC14 Life Canvas"]
  Q --> Exp["UC19 UC20 UC30 expiry and calendar"]
  Q --> Goal["UC16 checklist match"]
```

Implemented path today (backend): uploading a file inserts a `Document` with status `Processing`, runs OCR (`pdf-parse` / `tesseract.js`), classifies via rule-based category matching, then runs the full RAG indexing pipeline — `ChunkingService` → `EmbeddingProvider` → `VectorStoreProvider` → `FactsService` → three `AuxiliaryTask` records — before setting status to `Ready`. Text correction (UC07) increments `docVersion`, purges old chunks, and re-runs the full pipeline. `HybridSearchService` (dense vector + BM25 + RRF) powers UC12 everyday search. `RagService` (scope guard → facts store → hybrid retrieval → LLM generation → `VerificationService`) powers UC13 AI Assistant. All answers are grounded only in the requesting user's verified documents.

Flutter UI path today: the canvas draws fixed coordinates and links nodes when `(i + j)` is even. New goals are typed by hand and are not matched to existing documents. Seeded goals are pre-linked in `DemoData.buildGoals`. Admin suspend and issue updates change `DemoAccount` and `DemoIssue` only.

## Technology that is actually present

| Layer | Present in the repo | Specified or only labelled |
|---|---|---|
| Desktop UI | Flutter/Dart. `desktop_drop`, `file_picker`, `vector_math`, `http`, `shared_preferences`. Windows runner. | — |
| Client state | `WorkspaceController` + `DemoData`. Lost on refresh except the auth token in preferences. | — |
| API | Express 4, CORS, JSON. Auth routes: `POST /api/auth/register`, `/login`, `/logout`, `GET /api/auth/me`, `/users`, `PATCH /api/auth/users/:id/status`. Document routes: `POST /api/documents/upload`, `GET /api/documents`, `GET /api/documents/:id`, `PATCH /api/documents/:id/text`, `/details`, `/flag`, `DELETE /api/documents/:id/permanent`. Search routes: `POST /api/search`, `POST /api/search/ask`, `POST /api/search/reindex/:id`. Health: `GET /api/health`. | README still says the UI is not wired to a backend. Auth is fully wired. Document and search routes are fully wired. |
| Data store | MongoDB via Mongoose. Collections: `users`, `documents`, `chunks`, `documentfacts`, `auxiliarytasks`. `Chunk` stores page-aware text segments with 768-D embeddings (model name + dim stored per chunk). `DocumentFact` stores extracted key facts with source provenance. `AuxiliaryTask` queues background work (UC21/UC22/UC29). | Class diagram also has goals, issues, sessions, health logs. Those collections do not exist yet. |
| Auth | bcrypt cost 10. JWT 30 days. `Authorization: Bearer`. Server token versioning (`tokenVersion`) revokes JWT on logout and suspension. Client stores obfuscated token securely in Windows storage. | Startup restore validates token against `GET /api/auth/me`. Expired or revoked tokens cleared. |
| OCR, embeddings, LLM, vector DB, scanner, Google APIs, Windows notifications | Not in dependencies and not called. | Named in use cases and in the health screen’s sample labels. |

`ApiConfig.baseUrl` is `http://localhost:5000/api` on Windows and web, and `http://10.0.2.2:5000/api` on Android. The product target is Windows.

`AuthService.restore` is called at startup (`WorkspaceShell.initState`) and validates the stored token against `GET /api/auth/me`. If valid, the session is restored; if expired or revoked, stored credentials are cleared and the user is redirected to the sign-in form.

## Account module, verified

UC01–UC03 are fully implemented and verified with client and server automated test suites.

| Step | Verified behaviour |
|---|---|
| Register | Name, email, password, confirm password. Email regex. Password minimum 8 characters with letter and number. Match check. Duplicate email returns 409 and `alreadyRegistered`. Role is forced to `Owner`. Response 201 includes JWT. Client calls `applySession` and opens an empty Document Library (UC01 post-condition). |
| Login | Unknown email returns 404 and `noAccount`. `isSuspended` returns 403. Wrong password returns 401. Success returns role so the shell opens Admin Overview (Admin) or Home (Owner). Form displays tailored suspension and sign-up/login prompts. |
| Suspended login | Enforced on the server with 403 status. Suspended account cannot log in. On suspension, `tokenVersion` increments, immediately revoking active sessions. |
| Logout | Confirmation dialog. Then `POST /api/auth/logout` increments `tokenVersion` on the server and clears local storage. Old token is immediately rejected on protected routes with 401. Cancel stays on the page. |
| Admin creation | `backend/src/scripts/seedAdmin.js`. Pre-seeds Admin (`admin@docsphere.ai`) and Demo Owner (`demo.owner@docsphere.ai`) in MongoDB. |
| Demo access | “Open Owner demo” and “Open Admin demo” authenticate against `/api/auth/login` via `AuthService.login`, receiving real JWT tokens and roles. Bypasses are eliminated. |
| Role boundaries | Server-side `requireRole('Admin')` protects admin endpoints; client-side `WorkspaceController.go` strictly blocks Document Owners from accessing Admin screens and blocks Admins from personal document content. |

Gaps closed inside Account: startup session restore implemented; server-side token invalidation via token versioning implemented; JWT secret assertion without hardcoded literals; `GET /api/auth/me` used for startup validation; password weakness rule enforced; demo buttons authenticate through backend API.

## What an assistant must not assume

- A screen is not a finished use case. Library, search, assistant, canvas, goals, expiry, calendar, duplicates, contradictions, and admin actions are interactive sample state.
- Upload does not copy bytes, does not enforce a 20 MB or PDF/image limit, and the dialog text says there is no size limit. `README.md` still describes a 20 MB PDF/image check. Dropped files are not type-checked. “Sync Drive / Folder” inserts four invented file names for the chosen directory.
- Hide and soft-delete from the detail screen do not ask for confirmation. Permanent delete does ask twice, and only from the Deleted area.
- Backend search (UC12) uses hybrid dense-vector + BM25 retrieval with RRF and a confidence gate. Backend assistant (UC13) uses grounded RAG with deterministic verification; hidden and deleted documents are pre-filtered inside retrieval. The Flutter UI search screen and assistant screen are wired to `POST /api/search` and `POST /api/search/ask` respectively.
- Life Canvas links are not computed from shared names, dates, or topics. Related documents on the detail screen are hardcoded index pairs.
- Goal creation does not call a model. Editing a goal changes title and description only, not checklist items. Progress counts a linked doc that is not deleted, status `Ready`, and not expired. Hidden documents still count. Expired or deleted links count as not ready. The UI does not label a checklist row “Expired”.
- Admin suspend and issue updates change `DemoAccount` and `DemoIssue` only. They do not update MongoDB, so they cannot block a real login.
- Do not add translation or smart folders. The use-case document and README keep them out of scope.

## Known conflicts

| Topic | Use cases | Diagram or README | Code |
|---|---|---|---|
| Processing states | Processing, Needs Review, Pending Sorting, Pending Index, Failed, Ready, plus Hidden/Deleted | Class enum UPLOADED, EXTRACTED, CLASSIFIED, INDEXED, FAILED | Strings from the use cases, plus separate hidden/deleted flags |
| Issue status | New, In Progress, Resolved | OPEN, UNDER_REVIEW, RESOLVED | New, In Progress, Resolved |
| Account status | Active, Suspended | ACTIVE, SUSPENDED | Demo strings Active/Suspended. Mongo uses `isSuspended` boolean and `role` |
| Goal status | Not an enum. Progress percentage and missing/expired items | ACTIVE, COMPLETED, ARCHIVED | No status field |
| Source type | Scan, image, PDF, drag-drop, Drive, Photos, watched folder | UPLOAD, SCAN | Local pick or invented folder names. Category `Other`, type `Uploaded file` |
| Backend | Not named in the use-case document | README: Flutter UI, planned FastAPI, OCR, RAG, Qdrant, MongoDB, UI not wired | Flutter wired to Express auth. MongoDB users only. Health screen claims FastAPI and Qdrant are Ready |
| Empty library after register | UC01 lands on an empty library | Sequence step 6 says the same | `applySession` shows the seeded demo library |
| UC07 relationship | Includes UC06 and extends UC05 | Two identical extend edges to UC05. Include to UC06 is absent | Save sets Ready. Does not re-sort |
| Admin sequences | UC31–UC34 specified | Not drawn, except the UC02 suspension note | Demo screens only |

## Suggested build order

This is a recommendation from the dependency graph, not a claim that the work has started.

1. Close Account gaps: session restore, stop the JWT fallback secret, decide whether demo buttons stay.
2. Persist `Document` for the signed-in owner and return an empty library for a new owner.
3. Implement the document state machine in `docs/DFA_REVIEW.md` before OCR, so every later module has one status vocabulary.
4. UC05–UC08, then UC12–UC13, then Life Canvas links from UC08.
5. UC21–UC22 as extensions of indexing and of UC11.
6. Goals that match real documents, then expiry, reminders, and calendar from the same dates.
7. Admin APIs over the real `User` collection and real service checks. Keep document content off those payloads.

Widget tests in `test/widget_test.dart` cover the owner demo unhide path, admin navigation isolation, and two-step permanent delete. They do not cover the API.
