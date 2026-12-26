// RAG & Vector Search Configuration
require('dotenv').config();

module.exports = {
  // LLM generation configuration
  llm: {
    provider: process.env.RAG_LLM_PROVIDER || 'gemini', // 'gemini' | 'openai' | 'ollama'
    model: process.env.RAG_LLM_MODEL || 'gemini-3.5-flash-lite',
    apiKey: process.env.GEMINI_API_KEY || '',
    temperature: 0.1,
    maxOutputTokens: 1024,
  },

  // Embedding configuration (Multilingual Urdu + English)
  embedding: {
    provider: process.env.RAG_EMBEDDING_PROVIDER || 'gemini', // 'gemini' | 'local_onnx'
    model: process.env.RAG_EMBEDDING_MODEL || 'gemini-embedding-2',
    fallbackModel: 'gemini-embedding-001',
    dimension: 768,
    apiKey: process.env.GEMINI_API_KEY || '',
  },

  // Vector store configuration
  vectorStore: {
    provider: process.env.RAG_VECTOR_STORE || 'atlas', // 'atlas' | 'qdrant'
    indexName: 'chunk_vector_index',
    bm25IndexName: 'chunk_text_search',
  },

  // Retrieval & ranking thresholds
  retrieval: {
    topKDense: 25,
    topKBM25: 25,
    topKMerged: 10,
    topKFinal: 5,
    rrfK: 60,
    // Minimum dense cosine similarity threshold to trigger answer generation (otherwise abstain)
    confidenceGateThreshold: Number(process.env.RAG_CONFIDENCE_GATE) || 0.45,
  },

  // Chunking parameters (structure-aware, token-estimated)
  chunking: {
    targetTokens: Number(process.env.RAG_CHUNK_TOKENS) || 450,
    maxTokens: Number(process.env.RAG_CHUNK_MAX_TOKENS) || 700,
    minTokens: Number(process.env.RAG_CHUNK_MIN_TOKENS) || 60,
    overlapTokens: Number(process.env.RAG_CHUNK_OVERLAP_TOKENS) || 60,
    chunkSizeChars: 600,
    chunkSizeCharsLong: 800,
    chunkOverlapChars: 60,
    minChunkChars: 40,
  },

  // OCR quality gate thresholds
  ocr: {
    minOcrConfidence: Number(process.env.RAG_OCR_MIN_CONFIDENCE) || 50,
    minWordCount: 4,
    minAlphaRatio: 0.45,
    minDictionaryHitRatio: 0.05,
    maxSymbolRatio: 0.45,
  },

  // Classification ensemble
  classification: {
    confidenceThreshold: Number(process.env.RAG_CLASSIFICATION_THRESHOLD) || 0.55,
    uncategorizedCategory: 'uncategorized',
  },
};

