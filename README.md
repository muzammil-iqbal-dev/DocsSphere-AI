# DocSphereAI

DocSphereAI is a Flutter client with an Express/MongoDB backend. Real account sessions use backend authentication, document upload and lifecycle APIs, semantic search, and the grounded AI Assistant. Demo entry remains local sample data.

## Run locally

Requires Flutter and the Windows desktop toolchain. From the project folder:

```powershell
flutter pub get
flutter run -d windows
```

Start the backend from `backend` with its required `.env` configuration (`npm install`, then `npm run dev`). The client defaults to `http://localhost:5000/api` on desktop/web and `http://10.0.2.2:5000/api` on Android emulators. Configure another backend URL with:

```powershell
flutter run -d windows --dart-define=DOCSPHERE_API_BASE_URL=https://your-host/api
```

Backend document processing requires MongoDB. Gemini metadata, embeddings, and grounded response features require `GEMINI_API_KEY`; a vector provider can be configured through the backend environment. See [SEMANTIC_RAG_IMPLEMENTATION_REPORT.md](SEMANTIC_RAG_IMPLEMENTATION_REPORT.md) for current behavior and limitations.

## Current client and backend scope

The client includes authentication, document library and upload flows, smart search, multilingual assistant conversations with citations, document lifecycle controls, goals, calendar, expiry views, and separate admin navigation. Some areas remain sample/local or require additional persistence and integrations, including goals/calendar, scanner/webcam input, and selected duplicate/contradiction workflows.

Demo records are fictional and in memory. Real account documents are stored and owner-scoped by the backend. The application does not provide legal, medical, tax, or financial advice.
