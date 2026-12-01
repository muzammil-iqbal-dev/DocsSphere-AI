# DocSphereAI — Architecture and Workflows

This file records the intended architecture from the use cases and class diagram, and the architecture that is actually in the repository. Implementation status is in `docs/MODULE_IMPLEMENTATION_STATUS.md`. State-machine defects are in `docs/DFA_REVIEW.md`.

## 1. System context

```mermaid
flowchart TB
  Owner["Document Owner"]
  Admin["Admin"]
  Win["Flutter Windows app<br/>WorkspaceShell"]

  Owner --> Win
  Admin --> Win

  Win --> Local["In-memory workspace<br/>documents goals chat admin samples"]
  Win --> Prefs["shared_preferences<br/>token and user JSON"]
  Win --> Files["file_picker and desktop_drop<br/>names and sizes only"]

  Win --> API["Express /api"]
  API --> Mongo["MongoDB User"]

  Planned["Not in the repo:<br/>OCR, classifier, embeddings,<br/>vector index, LLM, Google OAuth,<br/>folder watcher, Windows toast"]
  Win -.-> Planned
```

The Windows app is one process. Page changes are assignments to `WorkspaceController.page`. There is no URL router.

## 2. Client structure

```mermaid
flowchart TD
  Main["lib/main.dart"] --> App["DocSphereApp"]
  App --> Shell["WorkspaceShell"]
  Shell --> Auth["AuthScreen when signedIn is false"]
  Shell --> Side["NavSidebar ownerNav or adminNav"]
  Shell --> Body["switch page"]
  Shell --> Ctrl["WorkspaceController"]
  Ctrl --> Demo["DemoData"]
  Auth --> Svc["AuthService"]
  Svc --> HTTP["package:http"]
  Ctrl --> Svc
```

`WorkspaceController` owns documents, goals, demo accounts, demo issues, chat turns, filters, the selected document, the calendar month, and the canvas transform. Screens call its methods. They do not talk to each other.

Owner destinations: Home, Document Library, Favourites, Pinned Documents, Hidden Documents, Deleted Documents, Document Details, Smart Search, AI Assistant, Life Canvas, Goal Dashboard, Calendar, Expiry Tracking, Settings, Profile.

Admin destinations: Admin Overview, Manage Accounts, Reported Issues, Usage & Service Health, Settings, Profile. Any other `go` target is rejected while `admin` is true.

## 3. Auth sequence that exists

```mermaid
sequenceDiagram
  actor Person as OwnerOrAdmin
  participant UI as AuthScreen
  participant API as POST /api/auth
  participant DB as MongoDB User

  Person->>UI: Sign Up or Log In
  UI->>API: JSON body
  API->>DB: find or create
  alt register 201 or login 200
    API-->>UI: token, id, fullName, email, role
    UI->>UI: save preferences and applySession
    UI->>UI: Home or Admin Overview
  else duplicate email 409
    API-->>UI: alreadyRegistered
  else unknown email 404
    API-->>UI: noAccount
  else suspended 403
    API-->>UI: isSuspended
  else bad password 401 or validation 400
    API-->>UI: message
  end
```

Logout asks for confirmation, sends `POST /api/auth/logout` with the bearer token to increment `User.tokenVersion` on MongoDB (invalidating the JWT server-side), then clears local secure storage and resets the controller state.

Session restoration executes on app launch via `AuthService.restore()` which validates the persistent session against `GET /api/auth/me`. Expired or revoked tokens are discarded and redirect to the login form.

Demo buttons ("Open Owner demo" and "Open Admin demo") authenticate through `AuthService.login` against the backend using seeded MongoDB credentials, obtaining verified JWTs and role assignments without client-side bypass.

## 4. Intended document sequence

From `SequenceDiagram.drawio` section B and the use-case flows. This is the required order. The app does not execute it.

```mermaid
sequenceDiagram
  actor Owner as DocumentOwner
  participant U as UC04 Upload
  participant R as UC05 Read
  participant C as UC07 Correct
  participant S as UC06 Sort
  participant I as UC08 Index
  participant D as UC21 Duplicate
  participant X as UC22 Contradiction

  Owner->>U: addDocument
  alt permission denied or bad type or upload failure
    U-->>Owner: explain, error, or retry
  else saved
    U->>R: file
    alt cannot open
      R-->>Owner: Failed, retry or upload again
    else low confidence
      R-->>Owner: Needs Review
      Owner->>C: corrected text
      C->>S: corrected text, skip second review
    else text ok
      R->>S: extracted text
    end
    alt AI unavailable
      S-->>Owner: Pending Sorting, retry later
    else classified
      S->>I: final text and details
      alt embeddings or index down
        I-->>Owner: Pending Index, retry later
      else indexed
        I->>D: possible duplicate
        I->>X: possible conflict
        I-->>Owner: Ready
      end
    end
  end
```

Section A is register and login. Section C is browse, details, edit, favourite, pin, hide, delete. Section C2 is unhide, restore, and permanent delete. Section D is search, assistant, and canvas. Section E is goals. Section F is expiry, reminder, and calendar. Section G is logout. There is no section for UC31–UC34.

UC04 in the sequence message is “Scan with Camera / Choose Image / Choose PDF”. Google Drive, Google Photos, and the watched folder are in the use-case text (flows 3.b–3.f) and are not separate lifelines on the sequence diagram.

## 5. Intended data flow after a document is Ready

```mermaid
flowchart LR
  Doc["Document Ready"] --> Lib["Library UC09-UC11"]
  Doc --> Vec["Search index"]
  Vec --> Q["UC12 query embedding"]
  Vec --> A["UC13 retrieved chunks"]
  Doc --> Links["Name date topic links"]
  Links --> Canvas["UC14"]
  Doc --> Exp["Expiry date"]
  Exp --> List["UC19"]
  Exp --> Rem["UC20"]
  Exp --> Cal["UC30"]
  Doc --> Match["Checklist match"]
  Match --> Goal["UC16"]
  Doc --> Flags["Duplicate and contradiction flags"]
```

Hide removes the document from library, search, assistant, canvas, and calendar, and keeps it in goal checks and expiry reminders. Soft delete removes it from library, search, assistant, canvas, and expiry, and marks linked checklist items missing. Permanent delete removes file, text, search data, and canvas links. None of those cascades exist beyond the in-memory flags described in the status doc. Canvas and assistant do not consult the flags. Calendar and expiry ignore `hidden` and honour `deleted` only.

## 6. Domain model from the class diagram

These types are specified in `ClassDiagram.drawio`. The Dart and Mongoose types that exist are listed in the last column. Associations below are the diagram labels, not code.

```mermaid
classDiagram
  class User
  class DocumentOwner
  class Admin
  class AuthSession
  class Document
  class Category
  class ExtractedText
  class KeyDetail
  class SearchIndexEntry
  class DocumentExpiry
  class Reminder
  class DuplicateFlag
  class Contradiction
  class Goal
  class GoalChecklistItem
  class ChatSession
  class ChatMessage
  User <|-- DocumentOwner
  User <|-- Admin
  User --> AuthSession : starts
  DocumentOwner --> Document : owns
  DocumentOwner --> Goal : sets
  Goal --> GoalChecklistItem : contains
  GoalChecklistItem --> Document : fulfilledBy
  Category --> Document : classifies
  Document --> ExtractedText : hasText
  Document --> KeyDetail : hasDetails
  Document --> SearchIndexEntry : indexedAs
  Document --> DocumentExpiry : tracks
  DocumentExpiry --> Reminder : triggers
  Document --> DuplicateFlag : duplicateOf
  Document --> Contradiction : conflicts
  ChatSession --> ChatMessage : contains
  ChatMessage --> Document : cites
```

Services on the diagram, with no Dart or Node counterparts: `DocumentProcessingService` (`extractText`, `classify`, `extractKeyDetails`, `prepareForSearch`), `AIAssistantService` (`answer`, `findSources`), `DuplicateDetector`, `ContradictionDetector`, `ReminderService`.

Enumerations on the diagram that disagree with the use cases are listed in `docs/DFA_REVIEW.md`. Extra class-diagram fields that the use cases do not ask for: `User.phoneNumber`, `AuthSession.ipAddress`, `Goal.targetDate`, `Goal.status`.

### What the code actually models

| Specified | Code |
|---|---|
| User | `backend/src/models/User.js` without phone or account-status enum. `UserSession` on the client is id, name, email, role, token |
| Document | `lib/models/doc.dart` flat strings and flags. No file path, hash, page count, or language |
| ExtractedText | `Doc.text` only. No raw versus corrected, no confidence |
| KeyDetail | Not a type. Expiry is one `DateTime?`. Author is one string |
| Category | A string, not an entity |
| SearchIndexEntry | Absent |
| Goal, GoalChecklistItem | `lib/models/goal.dart`. Item holds an optional `Doc` reference. No ids, no status |
| ChatSession, ChatMessage | `List<ChatTurn>` with a boolean and optional source doc |
| TechnicalIssue | `DemoIssue` |
| Admin account list | `DemoAccount` |
| ServiceHealthLog | Hardcoded rows in `health_screen.dart` |
| DuplicateFlag, Contradiction, Reminder, AuthSession record | Absent |

## 7. API surface

| Method | Path | Auth | Behaviour |
|---|---|---|---|
| POST | `/api/auth/register` | Public | Create Owner, validate password strength, return JWT |
| POST | `/api/auth/login` | Public | Verify credentials & suspension status, issue JWT with `tv` (tokenVersion) |
| POST | `/api/auth/logout` | Bearer | Invalidate JWT by incrementing `User.tokenVersion` in MongoDB |
| GET | `/api/auth/me` | Bearer | Validate session and return authenticated user profile |
| GET | `/api/auth/users` | Bearer (Admin) | List user accounts for administration without document details |
| PATCH | `/api/auth/users/:id/status` | Bearer (Admin) | Update suspension; increments tokenVersion on suspend to revoke sessions |
| GET | `/api/health` | Public | `{ status, service, timestamp }` |

No document, search, or goal backend routes exist yet.

## 8. Library and lifecycle behaviour in memory

```mermaid
stateDiagram-v2
  [*] --> Visible
  Visible --> Hidden : hide
  Hidden --> Visible : unhide
  Visible --> Deleted : delete
  Hidden --> Deleted : delete
  Deleted --> Visible : restore
  Deleted --> [*] : permanent delete
```

`Doc.status` stays whatever it was across these transitions, except `saveDocText`, which sets `Ready`. `effectiveStatus` is the label the UI prefers: Deleted, else Hidden, else `status`.

Expiry label, computed at read time, not stored:

| Condition | Label |
|---|---|
| No expiry | Valid |
| Expiry before now | Expired |
| Expiry within 30 days | Expiring Soon |
| Otherwise | Valid |

The use cases do not define the 30-day window. The code chose 30 days. Treat 30 as an implementation choice, not as a requirement, until the product states a reminder period.

## 9. Search and assistant as implemented (UC08, UC12, UC13) — Grounded RAG

### 9.1 UC08 — Indexing pipeline (triggered by UC04 upload and UC07 text correction)

```mermaid
flowchart TD
  DocText["Document OCR Text (UC05 / UC07)"] --> CS["ChunkingService.createChunks\nNFKC normalise, Urdu numeral map,\npage-aware split ~800 chars,\ncontext header injected"]
  CS --> EP["EmbeddingProvider.embed\ngemini-embedding-2 768-D\nfallback: LocalFeatureEmbeddingProvider"]
  EP --> VS["VectorStoreProvider.upsert\nAtlas Vector Search index\nfallback: in-memory cosine"]
  VS --> FS["FactsService.syncDocumentFacts\nGPA, CNIC, Passport, Expiry,\nAuthority -> DocumentFact collection"]
  FS --> AT["AuxiliaryTask records created\nUC21 dup-check, UC22 contradiction,\nLife-Canvas link, UC29 cleanup"]
  AT --> RDY["Document.status = Ready\n(index committed; aux tasks never block)"]
```

**Collections written during UC08:**

| Collection | Purpose |
|---|---|
| `chunks` | One document → many Chunk documents. Fields: `userId`, `docId`, `docVersion`, `pageNo`, `charStart/End`, `textOriginal`, `textNormalized`, `keywords`, `embeddingModel`, `embeddingDim`, `embedding[768]`, `hidden`, `deleted` |
| `documentfacts` | Structured key facts (CNIC, GPA, expiry …) with `sourceChunkId` and `sourceQuote` for deterministic verification |
| `auxiliarytasks` | Background work queue: `taskType`, `status` (Pending/Complete/Retry Pending), `attempts`, `error`, `userId` |

**Re-indexing (UC07 text correction):** `docVersion` is incremented; old Chunk documents for the previous version are purged; the full pipeline re-runs. Hidden/deleted flags propagate from Document to Chunk via `Chunk.updateMany`.

**UC29 permanent delete cleanup:** `deletePermanently` removes all Chunk, DocumentFact, and AuxiliaryTask records for the document atomically. If file unlink fails, a `permanent_delete_cleanup_uc29` AuxiliaryTask is queued for retry.

---

### 9.2 UC12 — Everyday Language Search

```mermaid
flowchart LR
  Q["Everyday Language Query"] --> HS["HybridSearchService"]
  HS --> DV["Dense Vector Search\n$vectorSearch pipeline\nuserId pre-filter, hidden=false,\ndeleted=false, top-k=20"]
  HS --> BM["BM25 Keyword Search\nAtlas Search $search\ntextNormalized + keywords"]
  DV --> RRF["RRF rank merge (k=60)"]
  BM --> RRF
  RRF --> Gate{"Confidence gate\ndense cosine >= 0.58?"}
  Gate -->|pass| Results["Ranked results with\nname, type, snippet"]
  Gate -->|fail| Empty["No results (honest)"]
```

- Dense search pre-filters `userId`, `hidden=false`, `deleted=false` inside `$vectorSearch`, never post-filter.
- Reciprocal Rank Fusion (k=60) merges dense and BM25 ranked lists.
- Confidence gate is on the **max dense cosine score** (not RRF), calibrated on the golden evaluation set.

---

### 9.3 UC13 — AI Assistant (Grounded RAG)

```mermaid
flowchart TD
  Qn["User Question"] --> SG{"Scope Guard\nadvice keywords?"}
  SG -->|yes| Decline["Polite refusal\n(UC13 alt 1.a / 3.a)"]
  SG -->|no| FQ["FactsService.queryVerifiedFact\n(CNIC / GPA / expiry / authority)\nwith docHint disambiguation"]
  FQ -->|hit + verified| FA["Fast facts answer\nwith sourceQuote citation"]
  FQ -->|miss| HR["HybridSearchService.search\ntop-5 chunks retrieved"]
  HR --> LLM["LlmProvider.generate\ngemini-2.0-flash\nstrict JSON schema output"]
  LLM --> VF["VerificationService\n1. verbatim quote in source chunk\n2. date/number normalisation\n3. chunk owner + hidden/deleted guard"]
  VF -->|verified| Ans["Answer + citations\n(doc name, page, exact quote)"]
  VF -->|rejected| Abs["Abstain: not found in documents"]
```

**Verification rules (all three must pass):**
1. The exact answer text appears verbatim (or after date/number normalisation) as a substring of the source chunk.
2. Date/number normalisation handles: `18-04-2029` = `April 18 2029`, Urdu/Western numerals, comma-separated numbers.
3. The source chunk belongs to the requesting user, is not hidden, and is not deleted.

**Abstention and fallback:**
- Verification fails → answer is **withheld**, user is told information was not found.
- AI unavailable → error shown with retry (UC13 alt 5.a).
- Advice question (legal/medical/tax/financial) → scope refusal (UC13 alt 1.a / 3.a).

**Providers (swappable via `ragConfig.js`):**

| Config key | Default | Fallback |
|---|---|---|
| `ragConfig.embedding.provider` | `gemini` → `gemini-embedding-2` (768-D) | `local` → `LocalFeatureEmbeddingProvider` |
| `ragConfig.llm.provider` | `gemini` → `gemini-2.0-flash` | `local` → `LocalFallbackLlmProvider` |
| `ragConfig.vectorStore.provider` | `atlas` → Atlas `$vectorSearch` | in-memory cosine similarity |

**Privacy note:** When `GEMINI_API_KEY` is set, document text is sent over TLS to the Gemini API (paid, no-training tier). When the key is absent, all processing is fully on-device via local fallback providers.


## 10. Goal progress

```mermaid
flowchart TD
  Items["Goal items"] --> Each{"linked doc exists?"}
  Each -->|no| Miss["not ready"]
  Each -->|yes| Ok{"not deleted and status Ready and not expired"}
  Ok -->|yes| Hit["ready"]
  Ok -->|no| Miss
  Hit --> Pct["percent = ready / item count"]
  Miss --> Pct
```

Hidden is not a failing condition, which matches UC25. The checklist is not rewritten when a document later becomes Ready unless the item was already linked. New goals created in the dialog store unlinked `GoalItem`s, so progress stays 0 until something assigns `item.doc`. Nothing in the create dialog assigns it.

## 11. Canvas

`GraphPainter` places at most six points at fixed offsets and draws a curve when `(i + j)` is even. Node positions are not a layout of shared entities. `InteractiveViewer` supplies pan and zoom. Selecting a node sets `selectedMapDoc` and shows that document’s own fields. The painter does not label an edge with a shared name, date, or topic.

## 12. Upload dialog and Document Processing Pipeline (UC04–UC07)

```mermaid
flowchart TD
  Add["Add Documents dialog"] --> Drop["DropTarget with file.path"]
  Add --> Pick["FilePicker.pickFiles allowMultiple"]
  Add --> Dir["FilePicker.getDirectoryPath (Real folder directory scan)"]
  Drop --> Row["LocalPick (name, size, extension, path, bytes)"]
  Pick --> Row
  Dir --> Row
  Row --> Up["POST /api/documents/upload (Multer 20MB limit, MIME filter)"]
  Up --> OCR["OcrService (pdf-parse / tesseract.js worker)"]
  OCR --> Class["ClassifierService (Academic, Identity, Finance, Legal, etc.)"]
  Class --> DB["MongoDB Document saved (Status: Ready / Needs Review / Failed)"]
  DB --> UI["WorkspaceController.docs updated"]
```

## 13. API Surface

| Method | Endpoint | Access | Purpose |
|---|---|---|---|
| POST | `/api/auth/register` | Public | Register new Document Owner account (UC01) |
| POST | `/api/auth/login` | Public | Authenticate Owner or Admin, return JWT (UC02) |
| POST | `/api/auth/logout` | Private | Invalidate token via tokenVersion increment (UC03) |
| GET | `/api/auth/me` | Private | Restore and validate active session |
| GET | `/api/auth/users` | Admin only | Retrieve list of registered accounts (UC31) |
| PATCH | `/api/auth/users/:id/status` | Admin only | Suspend / reactivate account (UC31, UC32) |
| POST | `/api/documents/upload` | Owner only | Upload file, extract text via OCR, classify, save (UC04-UC06) |
| GET | `/api/documents` | Owner only | Fetch all documents owned by authenticated user |
| GET | `/api/documents/:id` | Owner only | Fetch single document details |
| PUT | `/api/documents/:id/text` | Owner only | Manually correct OCR text and re-classify (UC07) |
| PUT | `/api/documents/:id/details` | Owner only | Update metadata (name, category, author, expiry) |
| PATCH | `/api/documents/:id/flag` | Owner only | Toggle favorite, pinned, hidden, or deleted flag |
| DELETE | `/api/documents/:id` | Owner only | Permanently delete document and file from disk (UC29) |
| POST | `/api/search` | Owner only | Search documents in everyday language with semantic ranking (UC12) |
| POST | `/api/search/ask` | Owner only | Ask AI Assistant question grounded in verified documents (UC13) |
| POST | `/api/search/reindex/:id` | Owner only | Re-index document into semantic chunks and keywords (UC08) |

## 14. Dependencies

Flutter (`pubspec.yaml`): `desktop_drop`, `file_picker`, `vector_math`, `http`, `shared_preferences`, `flutter_lints`.

Node (`backend/package.json`): `express`, `mongoose`, `bcryptjs`, `jsonwebtoken`, `cors`, `dotenv`, `multer`, `pdf-parse`, `tesseract.js`, `natural`, `string-similarity`, `mammoth`.

Scripts: `npm start`, `npm run dev` (`node --watch`), `npm run seed`, `npm test`.
