# DocSphereAI — Comprehensive Test Execution Report
## Module 01 (Account) & Module 02 (Document Processing)

**Generated:** November 9, 2026  
**Operating Environment:** Windows Desktop (Flutter client) + Express.js Backend + MongoDB Atlas  
**Test Results:**  
- **Backend Tests:** 33 / 33 Passed (100%)  
- **Flutter Client Tests:** 34 / 34 Passed (100%)  
- **Static Code Analysis (`flutter analyze`):** 0 Issues Found  

---

## 1. Summary of What Was Implemented and How It Works

### Module 01: Account Management (UC01, UC02, UC03)
- **Real Backend User Authentication**: Replaced in-memory mock users with a real MongoDB `User` schema using salted `bcryptjs` password hashing.
- **JWT Session Security & Revocation**: Tokens carry a `tv` (Token Version) claim. When an owner logs out (`POST /api/auth/logout`), the user's `tokenVersion` increments in MongoDB. Any previously issued JWT is immediately rejected with `401 Unauthorized`.
- **Persistent Session Restoration**: The Flutter app securely stores tokens via `AuthStorage`. On startup, `AuthService.restore()` calls `GET /api/auth/me`. If the token is valid, the session is restored without forcing a re-login. If revoked or expired, the session is cleared automatically.
- **Role-Based Isolation**: Admins are strictly forbidden from viewing personal documents. Owners are forbidden from accessing admin management pages. Newly registered owners start with an isolated, empty document library (UC01 post-condition).

### Module 02: Document Processing Pipeline (UC04, UC05, UC06, UC07)
- **Elimination of Fake/Hardcoded Uploads**: Replaced hardcoded client-side document insertions (`Doc(...)` with `'Other'` and fake `'Processing'`) with real multipart uploads sent to `POST /api/documents/upload`.
- **Generous File & Folder Support**:
  - File upload limits increased to **200 MB** to comfortably handle whole folders, high-resolution scans, multi-page PDFs, and slide decks.
  - The "Sync Drive / Folder" button now scans actual directories on disk for compatible files (`.pdf`, `.png`, `.jpg`, `.jpeg`, `.webp`, `.txt`), eliminating hardcoded simulated filenames.
- **Automated Text Extraction (OCR)**:
  - High-speed digital text extraction for PDFs via `pdf-parse`.
  - Machine-learning OCR for scanned images using `tesseract.js` worker with confidence scoring.
  - Documents with confidence <60% automatically transition to `Needs Review` (UC05 4.b).
- **Automated Classification & Key Detail Extraction (UC06)**:
  - Classifies documents into categories: `Academic`, `Identity`, `Licence`, `Finance`, `Legal`, `Research`, `Career`, `Presentations`, `Other`.
  - Extracts authority names and expiry dates using regex patterns.
  - Suggests clean document titles and generates summaries.
- **Manual Text Correction (UC07)**:
  - Side-by-side verification editor in Flutter (`_reviewText`).
  - Saving corrected text calls `PUT /api/documents/:id/text`, validates non-empty input, updates MongoDB, re-triggers classification, and transitions status to `Ready`.
- **Metadata, Flags & Deletion**:
  - `PUT /api/documents/:id/details`: Updates name, category, author, expiry in MongoDB.
  - `PATCH /api/documents/:id/flag`: Toggles favourite, pinned, hidden, and soft-deleted flags in MongoDB.
  - `DELETE /api/documents/:id`: Permanently deletes the document from MongoDB and unlinks the uploaded file from the disk storage.

---

## 2. Backend Automated Test Suite (`backend/test/`)

Run command: `cd backend; npm test`

### A. Module 01: Auth Tests (`backend/test/auth.test.js` — 17 Tests)

| # | Test Case Description | Tested Scenario / Flow | Result |
|---|---|---|:---:|
| 1 | **Rejects registration with missing fields** | Submits empty payload; expects `400 Bad Request`. | ✅ PASS |
| 2 | **Rejects registration with invalid email format** | Submits malformed email `not-an-email`; expects `400`. | ✅ PASS |
| 3 | **Rejects weak password** | Submits password `< 8` chars or without letters/numbers; expects `400`. | ✅ PASS |
| 4 | **Rejects password mismatch** | Submits non-matching `password` and `confirmPassword`; expects `400`. | ✅ PASS |
| 5 | **Successfully registers Document Owner (UC01)** | Submits valid user; verifies password hashed, role is `Owner`, returns JWT. | ✅ PASS |
| 6 | **Rejects duplicate email with 409 (UC01 alt)** | Registers existing email; expects `409 Conflict` with `alreadyRegistered: true`. | ✅ PASS |
| 7 | **Rejects login with missing credentials** | Submits blank email/password; expects `400`. | ✅ PASS |
| 8 | **Rejects login for non-existent email** | Queries unknown email; expects `404 Not Found` with `noAccount: true`. | ✅ PASS |
| 9 | **Rejects login with incorrect password** | Submits wrong password; expects `401 Unauthorized`. | ✅ PASS |
| 10 | **Authenticates pre-seeded Admin (UC02)** | Logs in seeded admin; verifies verified role `Admin` in returned JWT. | ✅ PASS |
| 11 | **Authenticates Demo Owner (UC02)** | Logs in seeded demo owner; verifies verified role `Owner` in returned JWT. | ✅ PASS |
| 12 | **Can access protected endpoint with active token** | Calls `GET /api/auth/me` with Bearer token; expects `200` with user profile. | ✅ PASS |
| 13 | **Logs out and invalidates token server-side (UC03)** | Calls `POST /api/auth/logout`; verifies subsequent calls with old token return `401`. | ✅ PASS |
| 14 | **Owner forbidden from Admin endpoints** | Owner token requests `GET /api/auth/users`; expects `403 Forbidden`. | ✅ PASS |
| 15 | **Admin can access account list without document leak** | Admin calls `GET /api/auth/users`; verifies account rows returned without docs. | ✅ PASS |
| 16 | **Admin suspends Document Owner (UC31)** | Admin patches `isSuspended: true`; verifies owner's active token is revoked. | ✅ PASS |
| 17 | **Admin reactivates Document Owner (UC32)** | Admin patches `isSuspended: false`; verifies owner can log in again. | ✅ PASS |

---

### B. Module 02: Document Tests (`backend/test/document.test.js` — 16 Tests)

| # | Test Case Description | Tested Scenario / Flow | Result |
|---|---|---|:---:|
| 18 | **Classifies Academic document & authority** | Transcript text analyzed; verifies category `Academic`, type `University Transcript`. | ✅ PASS |
| 19 | **Classifies Identity document** | National identity text analyzed; verifies category `Identity`, type `Passport / Identity`. | ✅ PASS |
| 20 | **Classifies Finance document & expiry** | Tax invoice analyzed; verifies category `Finance`, type `Tax Invoice`, parses expiry Date. | ✅ PASS |
| 21 | **Classifies Driving Licence** | Driver license text analyzed; verifies category `Licence`, type `Driving Licence`. | ✅ PASS |
| 22 | **Rejects unauthenticated requests** | Calls `GET /api/documents` without token; expects `401 Unauthorized`. | ✅ PASS |
| 23 | **Admin rejected from document endpoints** | Admin token requests `GET /api/documents`; expects `403 Forbidden` (privacy guard). | ✅ PASS |
| 24 | **Rejects upload with no file** | Calls `POST /api/documents/upload` without multipart file; expects `400`. | ✅ PASS |
| 25 | **Uploads file, runs OCR & classifies (UC04-06)** | Uploads text document; verifies status `Ready`, category `Academic`, saves in MongoDB. | ✅ PASS |
| 26 | **Returns document list for authenticated owner** | Calls `GET /api/documents`; verifies returned array contains uploaded document. | ✅ PASS |
| 27 | **Enforces owner isolation** | Different owner requests `GET /api/documents`; verifies count is 0 (isolation verified). | ✅ PASS |
| 28 | **Retrieves single document by ID** | Calls `GET /api/documents/:id`; verifies exact document returned. | ✅ PASS |
| 29 | **Rejects empty text correction (UC07)** | Calls `PUT /api/documents/:id/text` with whitespace; expects `400 Bad Request`. | ✅ PASS |
| 30 | **Updates text & re-sorts category (UC07)** | Corrects text to invoice; verifies status `Ready` and category changed to `Finance`. | ✅ PASS |
| 31 | **Updates metadata details** | Calls `PUT /api/documents/:id/details`; updates name & author in MongoDB. | ✅ PASS |
| 32 | **Toggles favorite & pinned flags** | Calls `PATCH /api/documents/:id/flag`; verifies boolean flags updated. | ✅ PASS |
| 33 | **Permanently deletes document (UC29)** | Calls `DELETE /api/documents/:id`; verifies removed from MongoDB and disk. | ✅ PASS |

---

## 3. Flutter Client Automated Test Suite (`test/`)

Run command: `flutter test`

### A. Auth Module Tests (`test/auth_module_test.dart` — 16 Tests)

| # | Test Case Description | Verified Behavior | Result |
|---|---|---|:---:|
| 1 | **Secure session storage** | Stores and reads obfuscated token without plaintext exposure. | ✅ PASS |
| 2 | **Expired token detection** | Parses JWT exp claim and automatically discards expired sessions. | ✅ PASS |
| 3 | **Storage clear** | Calling clear removes all locally saved credentials. | ✅ PASS |
| 4 | **UC01 Register saves session** | Calls register API, saves token, returns `Owner` role. | ✅ PASS |
| 5 | **UC01 Handles duplicate rejection** | Correctly catches 409 conflict and sets `alreadyRegistered`. | ✅ PASS |
| 6 | **UC02 Login authenticates** | Verifies credentials, stores token, returns active session. | ✅ PASS |
| 7 | **UC02 Rejects invalid credentials** | Does not store session upon bad password or missing user. | ✅ PASS |
| 8 | **UC02 Rejects suspended account** | Catches 403 suspension error and sets `isSuspended` flag. | ✅ PASS |
| 9 | **UC03 Logout invalidation** | Calls backend revocation endpoint and clears local session. | ✅ PASS |
| 10 | **Session restore: Valid token** | On restart, verifies token with `/api/auth/me` and restores session. | ✅ PASS |
| 11 | **Session restore: Revoked token** | Detects 401 from server, clears storage, lands on login screen. | ✅ PASS |
| 12 | **New owner starts with empty library** | Verifies newly registered owner receives empty document list (UC01 post-condition). | ✅ PASS |
| 13 | **Demo owner receives demo library** | Demo owner login initializes demonstration documents for prototype flows. | ✅ PASS |
| 14 | **Admin holds NO personal documents** | Admin login strictly forces `docs = []` (document privacy boundary). | ✅ PASS |
| 15 | **Role routing guard** | Document owner cannot navigate to admin screens (`WorkspaceController.go`). | ✅ PASS |
| 16 | **Logout resets controller** | Confirming logout erases in-memory user data and returns to sign-in. | ✅ PASS |

---

### B. Document Module Tests (`test/document_module_test.dart` — 15 Tests)

| # | Test Case Description | Verified Behavior | Result |
|---|---|---|:---:|
| 17 | **Doc.fromJson deserialization** | Maps MongoDB document JSON into `Doc` model with all properties. | ✅ PASS |
| 18 | **Doc.toJson serialization** | Serializes `Doc` instance to valid JSON map. | ✅ PASS |
| 19 | **fetchDocuments API** | Retrieves array of documents from backend and deserializes to `List<Doc>`. | ✅ PASS |
| 20 | **fetchDocument single API** | Retrieves single document details by ID. | ✅ PASS |
| 21 | **correctText (UC07) API** | Sends corrected text via PUT and returns re-classified document. | ✅ PASS |
| 22 | **updateDetails API** | Sends PUT request to update name, category, author, expiry. | ✅ PASS |
| 23 | **updateFlag API** | Sends PATCH request to update favorite, pinned, hidden, deleted. | ✅ PASS |
| 24 | **deletePermanently API** | Sends DELETE request and confirms permanent document erasure. | ✅ PASS |
| 25 | **Controller loadDocuments** | Fetches backend documents and updates `controller.docs`. | ✅ PASS |
| 26 | **Controller saveDocText (UC07)** | Updates in-memory text, syncs with backend, re-sorts category. | ✅ PASS |
| 27 | **Controller saveDocDetails** | Updates metadata in memory and synchronizes to MongoDB. | ✅ PASS |
| 28 | **Controller toggleFavorite & togglePin** | Toggles flags in memory and triggers backend PATCH. | ✅ PASS |
| 29 | **Controller hide & unhide** | Toggles hidden status and updates backend. | ✅ PASS |
| 30 | **Controller delete & restore** | Toggles soft-deleted state and updates backend. | ✅ PASS |
| 31 | **Controller permanentlyRemove** | Removes document from local list and executes permanent server deletion. | ✅ PASS |

---

### C. Widget Tests (`test/widget_test.dart` — 3 Tests)

| # | Test Case Description | Verified Behavior | Result |
|---|---|---|:---:|
| 32 | **Owner demo opens private workspace** | Verifies UI flows for document owner and unhiding documents. | ✅ PASS |
| 33 | **Admin demo has no document route** | Verifies Admin UI displays system management and no personal document views. | ✅ PASS |
| 34 | **Permanent deletion confirmation** | Verifies permanent erasure requires two-step confirmation dialogs. | ✅ PASS |

---

## 4. Verification Check Summary

```bash
# 1. Backend tests (Auth + Document Processing)
cd backend
npm test
# Result: 33 passed, 0 failed

# 2. Flutter client tests (Auth + Document Processing + Widget)
flutter test
# Result: 34 passed, 0 failed

# 3. Static code analysis
flutter analyze
# Result: No issues found!
```

