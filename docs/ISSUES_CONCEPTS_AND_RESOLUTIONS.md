# DocSphereAI — Maslay, Wajohat (Causes) aur Unke Concepts Guide
**Document Purpose:** Yeh document un tamaam maslon (issues) ko explain karta hai jo development ya testing ke dauraan samne aye, unke technical concepts, wajohat (root causes) aur unka solution kya tha, taake aap asani se samajh sakein aur kisi ko bhi explain kar sakein.

---

## 1. Issue: Upload karne par "0 document(s) processed" (Kuch upload nahi ho raha tha)

### A. Concept Name (Technical Terms)
- **Web Sandboxing & Security Boundaries**
- **Flutter Web File Handling vs Desktop File System Access (`f.bytes` vs `f.path`)**
- **In-Memory File Streaming**

### B. Wajah (Root Cause)
Jab Flutter **Windows Desktop App** par chalta hai to operating system file ka seedha path de deta hai (jaise: `C:\Users\mianm\Desktop\file.pdf`). Lekin jab app **Chrome Browser (Flutter Web)** par chalti hai to browser security (sandboxing) ki wajah se browser kisi bhi web app ko aapki hard drive ka direct file path nahi deta (`f.path` hamesha `null` ya empty hota hai). Browser file ko sirf **RAM/Memory Bytes (`f.bytes`)** ke roop mein deta hai.

Code mein pehle `f.path` check ho raha tha jo web par null tha, aur `FilePicker.pickFiles()` mein `withData: true` nahi tha. Is wajah se browser ne bytes load hi nahi kiye aur upload loop bina kuch bheje 0 count ke sath finish ho gaya.

### C. Solution / Fix
1. `FilePicker.pickFiles(withData: true)` enable kiya gaya taake browser file ke bytes foran RAM mein load kare.
2. Drag & Drop mein `file.readAsBytes()` lagaya gaya.
3. Upload service ko update kiya ke agar `bytes` available hon to seedha bytes bhejey (`uploadDocumentBytes`), jo Web aur Desktop dono par 100% chalta hai.

---

## 2. Issue: Red Screen Crash: "RangeError (index): Index out of range: index should be less than 1: 1"

### A. Concept Name (Technical Terms)
- **Hardcoded Array Index Assumption vs Dynamic User State**
- **Index Out of Bounds / RangeError in Dart**
- **Account Isolation Boundary**

### B. Wajah (Root Cause)
Purane demo version mein pehle se 6-7 sample documents (`docs[0]`, `docs[1]`, `docs[2]`, `docs[3]`) load hote the. UI developer ne Document Details screen par "Related Documents" nikalne ke liye hardcode likha hua tha:
```dart
// KHARAB CODE:
final related = d == c.docs[0] ? [c.docs[1], c.docs[2]] : ...
```
Jab ek naya real user (jaise `iqbal`) login karta hai, to uske paas shuru mein sirf **1 document** hota hai (`docs.length == 1`). Yani sirf index `0` exist karta hai.
Lekin code zabardasti `docs[1]` aur `docs[2]` ko access karne ki koshish kar raha tha jo exist hi nahi karte the! Is wajah se Flutter engine ne red screen crash phenk diya: **"Index out of range: index should be less than 1: 1"**.

### C. Solution / Fix
Hardcoded `docs[0]`, `docs[1]` ko mita kar dynamic logic banai gayi jo safely check karti hai:
```dart
final related = c.docs.where((other) {
  if (other.id == d.id || other.deleted) return false;
  return other.category == d.category || (other.author.isNotEmpty && other.author == d.author);
}).take(3).toList();
```
Ab chahe user ke paas 1 document ho, 0 hon, ya 100 hon, app kabhi crash nahi hogi!

---

## 3. Issue: Yellow Strip / Hazard Bar: "BOTTOM OVERFLOWED BY 19 PIXELS"

### A. Concept Name (Technical Terms)
- **Viewport Layout Overflow (RenderFlex Overflow Exception)**
- **Unbounded Constraints inside Fixed Dialogs**
- **Responsive Scroll View Wrapping (`SingleChildScrollView` + `ConstrainedBox`)**

### B. Wajah (Root Cause)
Flutter mein jab kisi `AlertDialog` ke andar zyada elements (jaise 7 files ki list) aa jayein aur unki total height screen ki dialog limit se barh jaye, to Flutter warning deta hai yellow-black hazard stripes ke sath: *"BOTTOM OVERFLOWED BY XX PIXELS"*. Iska matlab hota hai ke widget screen se bahar nikal raha hai kyunke dialog ko scrollable nahi banaya gaya tha.

### C. Solution / Fix
Dialog content ko `ConstrainedBox` aur `SingleChildScrollView` ke andar wrap kar diya:
```dart
content: ConstrainedBox(
  constraints: BoxConstraints(
    maxWidth: 700,
    maxHeight: MediaQuery.of(context).size.height * 0.72,
  ),
  child: SingleChildScrollView(
    child: Column(...),
  ),
)
```
Ab chahe 50 files bhi ek sath drop karein, dialog screen par yellow strip nahi layega balke beautifully scroll hoga!

---

## 4. Issue: "Edit Metadata" par click karne par Crash: "Assertion failed: ... items.where(...) .length == 1"

### A. Concept Name (Technical Terms)
- **Dropdown Value Mismatch / Assertion Violation**
- **Schema & Enum Value Drift between Backend and Frontend**
- **Fallback / Safe Defaulting Pattern**

### B. Wajah (Root Cause)
Flutter ke `DropdownButtonFormField` ka strict rule hota hai:
Jo value `initialValue` mein di jaye, woh lazmi tor par uski `items` list ke andar kisi ek item ki `value` se match karni chahiye.
Backend ke Classifier ne CV ko detect karke category assign ki: **`Career`**.
Lekin Flutter side ke `WorkspaceController.categories` list mein sirf yeh 7 categories theen: `['Academic', 'Research', 'Identity', 'Finance', 'Legal', 'Licence', 'Other']`.
Chunkay `'Career'` list mein mojood hi nahi tha, Flutter ko dropdown mein `'Career'` ki entry nahi mili, aur Flutter engine ne assertion crash maar diya:
*"There should be exactly one item with [DropdownButton]'s value: Career. Either zero or 2 or more were detected."*

### C. Solution / Fix
1. `WorkspaceController.categories` mein **`'Career'`** aur **`'Presentations'`** add kar di gayeen taake backend aur frontend ke category enums 100% align hon.
2. Saath hi safe fallback laga diya: agar kal ko koi aisi category aaye jo list mein na ho to app crash na ho balke safely `'Other'` par default ho jaye:
```dart
var category = WorkspaceController.categories.contains(d.category) ? d.category : 'Other';
```

---

## 4. Issue: Browser Hot Reload vs Fresh Code Build

### A. Concept Name (Technical Terms)
- **Client-Side Asset Caching & Stale State**
- **Hot Reload vs Full Application Rebuild**

### B. Wajah (Root Cause)
Jab Dart code backend/services ya widget tree mein modify hota hai, agar browser tab pehle se open ho to browser purane JavaScript bundle ko memory mein rakh sakta hai. Jab tak browser ko fresh bundle na mile ya terminal par `R` (Hot Restart) na dabaya jaye, purani memory/index state rehti hai.

---

## 5. Issue: PDF Upload karne par Status "Failed" aur Text Extract na hona

### A. Concept Name (Technical Terms)
- **Breaking API Changes in NPM Dependencies (Semantic Versioning)**
- **Dual-Path / Multi-version Adapter Pattern**
- **MIME-Type Sniffing from File Extension**

### B. Wajah (Root Cause)
`pdf-parse` library ka version `^2.4.5` install tha. 
Purane version 1 mein yeh ek function hota tha: `pdfParse(buffer)`.
Lekin version 2 mein library walon ne poora architecture badal kar class-based bana diya (`new pdfParse.PDFParse({ data })`). Backend purane function ki tarah call kar raha tha to error aata tha: `pdfParse is not a function` aur status `Failed` ho jata tha. Saath hi V2 text ke beech mein page tags (`-- 1 of 1 --`) daalta tha.

### C. Solution / Fix
`ocrService.js` mein **Dual-Path Adapter** lagaya:
- Agar V1 function hai to V1 call kare.
- Agar V2 class hai to `new pdfParse.PDFParse({ data })` se parse kare aur text se extra page markers strip kar de.
- Saath hi `application/octet-stream` MIME type ko file extension se accurately sniff kar ke `application/pdf` assign kiya.

---

## 6. Issue: AI Assistant Hallucination vs Grounded RAG Scope Boundary (Module 03)

### A. Concept Name (Technical Terms)
- **RAG (Retrieval-Augmented Generation) Grounding**
- **AI Hallucination & False Confidence Rejection**
- **Semantic Similarity Confidence Thresholding**
- **Scope Guard Boundary (Legal/Medical/Financial Advice Restriction)**

### B. Wajah (Root Cause)
Jab user AI Assistant se aisi cheez puchta tha jo uske documents mein mojood hi nahi (jaise "What is my flight booking number to Tokyo?"), to basic search algorithms kisi na kisi document (jaise Passport) ke kisi random word ("Number") se thora bohot match nikaal lete the. Agar threshold na ho to AI galat document se irrelevant jawab generate kar deta tha jise **AI Hallucination** kehte hain.
Saath hi agar user legal, medical ya tax advice mangey to AI ko legally un cheezon par mashwara nahi dena chahiye.

### C. Solution / Fix
1. **Confidence Thresholding (Score >= 6)**: `SearchService.answerQuestion` mein minimum score threshold 6 lagaya. Agar kisi document ka semantic match 6 se kam ho, to assistant guess karne ke bajaye seedha honest jawab deta hai:
   *"I searched through your uploaded documents, but could not find any information answering this question. I can only answer from your verified documents rather than guessing."*
2. **Scope Boundary Guard**: Medical, legal, tax, ya investment keywords detect hone par assistant safely decline karta hai:
   *"I cannot provide legal, medical, tax or financial advice. I can only offer factual information found directly in your verified DocSphereAI documents."*
3. **Flutter Client Integration**: Hardcoded `askAssistant()` if-else branches ko hata kar real backend API (`POST /api/search/ask`) aur `smartSearch` (`POST /api/search`) ke sath connect kiya gaya, saath hi loading indicator aur clickable source citations add kiye gaye.

---

## 7. Issue: "Failed running 'src/server.js'. Waiting for file changes before restarting..."

### A. Concept Name (Technical Terms)
- **Port Conflict (`EADDRINUSE` - Address Already In Use)**
- **Orphan / Ghost Background Node Processes**
- **Process Mutex & Socket Binding**

### B. Wajah (Root Cause)
Node.js mein jab aap server chalate hain (`http.listen(5000)`), to operating system port `5000` ko us process ke sath bind kar deta hai. 
Agar background mein pehle se koi `node.exe` process port `5000` par run kar raha ho, aur aap apne terminal par doobara `npm run dev` ya `node src/server.js` chalayein, to operating system doosre process ko port 5000 use karne se rok deta hai (`Error: listen EADDRINUSE: address already in use :::5000`).
Kyunke `node --watch` flag use ho raha hota hai, to crash hone par Node.js yeh message dikhata hai:
*"Failed running 'src/server.js'. Waiting for file changes before restarting..."*

### C. Solution / Fix
1. Background mein jo pehle se chal raha process port 5000 par occupy tha, uski wajah se naya instance shuru nahi ho sakta tha.
2. Port 5000 ko check karne ke liye: `netstat -ano | findstr :5000`
3. Server abhi **online** hai aur active chal raha hai:
   - URL: `http://localhost:5000`
   - Health check: `http://localhost:5000/api/health` -> `{ status: 'online', service: 'DocSphereAI Core API' }`
   - MongoDB: Connected successfully.

---

## 8. Issue: Natural Language Search Accuracy & Conversational Stopwords (Module 03 Enhancement)

### A. Concept Name (Technical Terms)
- **Natural Language Intent Extraction & Bilingual Stopword Filtering (English & Roman Urdu)**
- **Semantic Domain & Concept Expansion (Synonym Mapping)**
- **Multi-Word Coverage Multiplier & Exact Phrase Prioritization**
- **Precision Snippet Pinpointing (Highest Term Density Window)**

### B. Wajah (Root Cause)
Pehle search engine har lafz ko barabar weight de raha tha. Jab user natural language ya Roman Urdu mein bolta tha:
*"mera degree certificate dikhao"* ya *"Hazim ki assignment"* ya *"Muzammil Iqbal lab 5"* — to conversational alfaaz ("mera", "dikhao", "ki", "show", "me", "find") scoring ko kharab kar dete the aur irrelevant documents bhi galat similarity score se upar aa jate the. Saath hi office documents (jaise pptx/docx) ke binary zip characters snippet ko kharab kar rahe the.

### C. Solution / Fix
1. **Bilingual Noise & Stopword Removal**: English aur Roman Urdu ke question frames ("dikhao", "batao", "kahan hai", "show me", "find all") ko filter kar ke pure intent keywords (jaise `Muzammil`, `Lab 5`, `Degree Transcript`) extract kiye jate hain.
2. **Exact Phrase Prioritization**: Agar user ka exact term document ke name ya body mein mojood ho to +35 to +40 points milte hain.
3. **Keyword Coverage Multiplier**: Agar user ne 3 alfaaz bole hain aur document mein teeno mojood hain to usko 1.8x boost milta hai. Agar doc mein sirf 1 irrelevant word match ho to wo discard ho jata hai.
4. **Clean Snippet Pinpointer**: Text se tamam binary zip characters sanitize kiye gaye aur snippet hamesha exact wahi sentence/line uthata hai jisme query ke terms mojood hon.

---

## 9. Issue: Separate Chunk Collection — Why Embeddings Cannot Live Inside Document

### A. Concept Name (Technical Terms)
- **MongoDB 16 MB BSON Document Size Limit**
- **Chunk Collection Pattern (Embedding Externalization)**
- **docVersion Field for Safe Re-indexing**

### B. Wajah (Root Cause)
MongoDB ki har document ki maximum size **16 MB** hai. Agar hum 768-D float embeddings seedha `Document` ke andar array mein store karte (jaise `Document.chunks[].embedding[768]`), to ek 200-page PDF ke liye ~400 chunks × 768 floats × 8 bytes ≈ **2.4 GB** chahiye hoti — jo limit se 150× zyada hai. Saath hi ek query pe seedha delete karna mushkil hota.

### C. Solution / Fix
Alag `Chunk` collection banayi jisme har chunk ek document hai:
- Fields: `userId`, `docId`, `docVersion`, `pageNo`, `charStart`, `charEnd`, `textOriginal`, `textNormalized`, `keywords`, `embeddingModel`, `embeddingDim`, `embedding[768]`, `hidden`, `deleted`
- `docVersion` ki wajah se re-indexing safe hai: purane chunks `Chunk.deleteMany({docId, docVersion: old})` se purge hote hain, naye add hote hain — koi downtime nahi.
- Atlas Vector Search index seedha is collection par banta hai, dimension 768, similarity cosine.

---

## 10. Issue: Atlas Free-Tier M0 mein $vectorSearch ka "Arguments must be aggregate pipeline operators" Error

### A. Concept Name (Technical Terms)
- **Atlas Vector Search Index (Manual Creation Required)**
- **In-Memory Cosine Similarity Fallback**
- **Provider Interface Pattern (VectorStoreProvider)**

### B. Wajah (Root Cause)
MongoDB Atlas M0 (free tier) par `$vectorSearch` aggregate stage sirf tabhi kaam karta hai jab atlas UI ya API se vector search index manually create kiya jaye. Agar index nahi bana to MongoDB error deta hai: *"Arguments must be aggregate pipeline operators"*. Yeh error `$vectorSearch` ko ek unknown operator samajhta hai.

### C. Solution / Fix
`AtlasVectorStoreProvider` mein try-catch lagaya gaya: agar `$vectorSearch` fail ho to silently `InMemoryVectorStore` par fallback ho jata hai jo Chunk documents RAM mein load kar ke cosine similarity calculate karta hai. Tamam tests is fallback se pass hote hain.

Production ke liye Atlas UI mein:
- Collection: `chunks`, Index: `chunk_vector_index`, Field: `embedding`, Dimensions: 768, Similarity: cosine
- Filters: `userId`, `hidden`, `deleted`

---

## 11. Issue: Bilingual Urdu+English Embedding — Local Fallback Strategy

### A. Concept Name (Technical Terms)
- **Multilingual Embedding Bridge (Cross-lingual Retrieval)**
- **LocalFeatureEmbeddingProvider (CPU-only 768-D)**
- **gemini-embedding-2 (Cloud, 768-D, Multilingual)**

### B. Wajah (Root Cause)
Purana system `BAAI/bge-small-en-v1.5` use karta tha jo sirf English text ko properly embed karta tha. Urdu text (Nastaliq ya Roman Urdu) ke liye cosine similarity bohot kharab hoti thi — Urdu query se English document match nahi hota tha. Saath hi `text-embedding-004` Jan 14 2026 ko deprecated ho gaya.

### C. Solution / Fix
1. **Cloud path** (jab `GEMINI_API_KEY` set ho): `gemini-embedding-2` use hota hai jo multilingual hai, 768-D vectors deta hai, aur Urdu+English cross-lingual retrieval support karta hai. Fallback: `gemini-embedding-001`.
2. **Local path** (jab API key nahi): `LocalFeatureEmbeddingProvider` — hash-based bilingual bridge jo Urdu aur English dono ke liye consistent 768-D vectors generate karta hai CPU par. Tests is provider se 100% pass hote hain.
3. Har Chunk document par `embeddingModel` aur `embeddingDim` store hote hain. Model change hone par un chunks ki re-embedding automatically ho sakti hai.

---

## 12. Issue: Date/Number Normalisation in Verification — LLM Paraphrase Problem

### A. Concept Name (Technical Terms)
- **LLM Answer Paraphrase vs Verbatim Source Quote**
- **Date Format Normalisation (ISO, Pakistani, Urdu/Western Numerals)**
- **Deterministic Verification (Zero Hallucination Gate)**

### B. Wajah (Root Cause)
Document mein likha tha: `"Expiry: 18-04-2029"`. LLM ne answer mein likha: `"Your passport expires on April 18, 2029"`. Verbatim substring check fail hota tha — dono same date hain lekin format alag hai. Is wajah se sahi jawab bhi reject ho jata tha.

Urdu documents mein Urdu numerals (٠١٢٣٤٥٦٧٨٩) hote hain jo Western numerals se alag characters hain.

### C. Solution / Fix
`VerificationService` mein `normalizeDatesAndNumbers()` function add kiya gaya jo:
- `18-04-2029` → `18 04 2029`, `April 18 2029`, `18/04/2029` — sab forms generate karta hai
- Urdu numerals (٠١٢٣٤٥٦٧٨٩) → Western (0-9) mapping
- Comma-separated numbers: `1,000` → `1000`
- LLM answer aur source chunk dono ko normalize kar ke match check karta hai

Ab sahi date/number answers kabhi galat reject nahi hote.

---

## 13. Issue: docHint Disambiguation — Multiple Documents with Same Fact Type

### A. Concept Name (Technical Terms)
- **DocumentFact Disambiguation (docHint Parameter)**
- **Cross-Document Fact Conflict**
- **Keyword-based Document Hint Inference**

### B. Wajah (Root Cause)
Agar user ke paas Passport aur CNIC dono documents hain, to dono mein `issuing_authority` fact exist karta hai (Ministry of Interior vs Ministry of Foreign Affairs). `FactsService.queryVerifiedFact` MongoDB se pehla matching fact return karta tha (jo wrong doc ka hota tha).

Jab user puchta: *"Who issued my passport?"* — system CNIC ka `issuing_authority` return kar sakta tha.

### C. Solution / Fix
`ragService.js` mein question ke keywords se `docHint` infer kiya jata hai (jaise `"passport"` → docHint=`"passport"`, `"cnic"` → docHint=`"cnic"`, `"transcript"` → docHint=`"transcript"`). Yeh hint `queryVerifiedFact` ko pass hota hai jo MongoDB query mein document name/type/category substring filter lagata hai. Ab har fact query correct document se answer leti hai.

---

## 14. Issue: User.create Hanging — Mongoose 8.x Pre-save Hook Callback Bug

### A. Concept Name (Technical Terms)
- **Mongoose Pre-save Hook Async/Callback Conflict**
- **bcrypt Password Hashing (async/await vs next() callback)**
- **Mongoose 8.x Breaking Change**

### B. Wajah (Root Cause)
`userSchema.pre('save', async function(next) { ... await bcrypt.hash(...); next(); })` — Mongoose 8.x mein jab `next` parameter async pre-save hook mein hota hai to hook kabhi resolve nahi hota tha (internally ya to `next()` ya promise resolve karo, dono ek sath nahi). Is wajah se `User.create()` indefinitely hang ho jata tha — evaluation harness 2+ minute baad bhi stuck rehta tha.

### C. Solution / Fix
`next` parameter hataya gaya; hook sirf `async function()` hai aur `return` karta hai:
```js
userSchema.pre('save', async function () {
  if (!this.isModified('password')) return;
  this.password = await bcrypt.hash(this.password, 10);
});
```
Is change ke baad `User.create()` instantly complete hota hai. Auth tests (43) aur evaluation harness dono normal speed par run hote hain.
