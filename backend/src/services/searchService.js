// Smart Search & Chunking Service (UC08, UC12, UC13)
// High-Precision Vector Embeddings & RAG (Retrieval-Augmented Generation) Engine
const natural = require('natural');
const { GoogleGenerativeAI } = require('@google/generative-ai');

const tokenizer = new natural.WordTokenizer();

// Common conversational stopwords in English and Roman Urdu to extract pure user intent
const STOP_WORDS = new Set([
  'show', 'me', 'find', 'get', 'where', 'is', 'which', 'what', 'who', 'when', 'how', 'about',
  'the', 'a', 'an', 'of', 'to', 'for', 'in', 'on', 'at', 'by', 'from', 'with', 'any', 'all',
  'please', 'can', 'you', 'tell', 'does', 'my', 'your', 'our', 'it', 'its', 'this', 'that',
  'give', 'look', 'search', 'need', 'want', 'have',
  // Roman Urdu conversational noise
  'dikhao', 'batao', 'kahan', 'hai', 'kya', 'mera', 'meri', 'mere', 'mujhe', 'mujhko',
  'wala', 'wali', 'wale', 'ka', 'ki', 'ke', 'ko', 'se', 'mai', 'me', 'par', 'bhai', 'yaar',
  'dekhna', 'lao', 'nikalo', 'karo'
]);

class SearchService {
  /**
   * Sanitizes text to remove non-printable characters or binary artifact residues
   * @param {string} text Raw text
   * @returns {string} Clean human-readable text
   */
  static cleanText(text) {
    if (!text) return '';
    return text
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F\uFFFD]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * Generates a 64-dimensional numerical feature embedding vector for text
   * Uses hashing trick + term frequency weighting for vector space projection
   * @param {string} text Text to embed
   * @returns {number[]} 64-element normalized vector
   */
  static generateEmbeddingVector(text) {
    const dim = 64;
    const vec = new Array(dim).fill(0);
    if (!text || text.trim().length === 0) return vec;

    const words = tokenizer.tokenize(text.toLowerCase()) || [];
    for (const w of words) {
      if (STOP_WORDS.has(w) || w.length < 2) continue;
      let hash = 0;
      for (let i = 0; i < w.length; i++) {
        hash = (hash << 5) - hash + w.charCodeAt(i);
        hash |= 0;
      }
      const idx = Math.abs(hash) % dim;
      vec[idx] += 1;
    }

    // L2 Normalize the vector so cosine similarity is direct dot product
    let norm = 0;
    for (let i = 0; i < dim; i++) norm += vec[i] * vec[i];
    norm = Math.sqrt(norm);
    if (norm > 0) {
      for (let i = 0; i < dim; i++) vec[i] = Math.round((vec[i] / norm) * 1000) / 1000;
    }
    return vec;
  }

  /**
   * Calculates Cosine Similarity between two numerical vectors
   * @param {number[]} vecA First vector
   * @param {number[]} vecB Second vector
   * @returns {number} Cosine similarity between 0 and 1
   */
  static cosineSimilarity(vecA, vecB) {
    if (!vecA || !vecB || vecA.length === 0 || vecB.length === 0) return 0;
    let dot = 0;
    let normA = 0;
    let normB = 0;
    const len = Math.min(vecA.length, vecB.length);
    for (let i = 0; i < len; i++) {
      dot += vecA[i] * vecB[i];
      normA += vecA[i] * vecA[i];
      normB += vecB[i] * vecB[i];
    }
    const denom = Math.sqrt(normA) * Math.sqrt(normB);
    return denom > 0 ? dot / denom : 0;
  }

  /**
   * Extracts meaningful keywords from a natural language query
   * @param {string} query User query
   * @returns {string[]} Array of lowercased meaningful tokens
   */
  static extractKeywords(query) {
    if (!query) return [];
    const tokens = ChunkingService.normalizeText(query).toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
    return tokens.filter((t) => !STOP_WORDS.has(t) && t.length >= 2);
  }

  /**
   * UC08: Splits document text into semantic chunks and creates numerical vector embeddings
   * @param {string} text Extracted document text
   * @returns {{chunks: Array<{text: string, chunkIndex: number, keywords: string[], embedding: number[]}>, searchIndex: string[]}}
   */
  static prepareDocumentChunks(text) {
    if (!text || text.trim().length === 0) {
      return { chunks: [], searchIndex: [] };
    }

    const cleanText = this.cleanText(text);
    // Split into sentences / paragraphs of ~250-400 characters
    const paragraphs = cleanText
      .split(/\n\s*\n|\.\s+/)
      .map((p) => p.trim())
      .filter((p) => p.length > 10);

    const chunks = [];
    const fullTokens = new Set();

    let currentChunk = '';
    let chunkIdx = 0;

    for (const para of paragraphs) {
      if (currentChunk.length + para.length > 450 && currentChunk.length > 0) {
        const words = tokenizer.tokenize(currentChunk.toLowerCase()) || [];
        const keywords = Array.from(new Set(words.filter((w) => w.length > 2)));
        keywords.forEach((k) => {
          fullTokens.add(k);
          fullTokens.add(natural.PorterStemmer.stem(k));
        });

        const embedding = this.generateEmbeddingVector(currentChunk);

        chunks.push({
          text: currentChunk,
          chunkIndex: chunkIdx++,
          keywords: keywords.slice(0, 20),
          embedding,
        });
        currentChunk = para;
      } else {
        currentChunk = currentChunk ? `${currentChunk} ${para}` : para;
      }
    }

    if (currentChunk.length > 0) {
      const words = tokenizer.tokenize(currentChunk.toLowerCase()) || [];
      const keywords = Array.from(new Set(words.filter((w) => w.length > 2)));
      keywords.forEach((k) => {
        fullTokens.add(k);
        fullTokens.add(natural.PorterStemmer.stem(k));
      });

      const embedding = this.generateEmbeddingVector(currentChunk);

      chunks.push({
        text: currentChunk,
        chunkIndex: chunkIdx,
        keywords: keywords.slice(0, 20),
        embedding,
      });
    }

    return {
      chunks,
      searchIndex: Array.from(fullTokens),
    };
  }

  /**
   * UC12: Semantic & Natural Language Ranked Search using Vector Embeddings & Multi-Signal Scoring
   * @param {string} query User search query in everyday language
   * @param {Array<object>} documents List of Document model objects
   * @returns {Array<{document: object, score: number, matchingSnippet: string, matchedChunk: string, cosineSim: number}>}
   */
  static search(query, documents) {
    if (!query || query.trim().length === 0 || !documents || documents.length === 0) {
      return [];
    }

    const qClean = this.cleanText(query).toLowerCase();
    const rawKeywords = this.extractKeywords(qClean);
    if (rawKeywords.length === 0) return [];

    // Generate numerical embedding for user query (UC12 step 2)
    const queryVector = this.generateEmbeddingVector(query);

    const results = [];

    for (const doc of documents) {
      if (doc.status !== 'Ready' && doc.status !== 'Needs Review') continue;

      const docName = this.cleanText(doc.name || '').toLowerCase();
      const docCategory = this.cleanText(doc.category || '').toLowerCase();
      const docType = this.cleanText(doc.type || '').toLowerCase();
      const docAuthor = this.cleanText(doc.author || '').toLowerCase();
      const docText = this.cleanText(doc.text || '').toLowerCase();
      const docSummary = this.cleanText(doc.summary || '').toLowerCase();
      const searchIndex = doc.searchIndex || [];

      let score = 0;
      let matchedCount = 0;
      let maxCosine = 0;
      let bestSnippet = docSummary || '';
      let bestChunkText = '';

      // 1. Exact continuous phrase match bonus
      if (docName.includes(qClean)) {
        score += 35;
      } else if (docText.includes(qClean)) {
        score += 20;
      }

      // 2. Keyword & Stem overlap
      for (const kw of rawKeywords) {
        const stem = natural.PorterStemmer.stem(kw);
        let kwMatched = false;

        if (docName.includes(kw)) {
          score += 16;
          kwMatched = true;
        } else if (docName.split(/\s+/).some((w) => natural.PorterStemmer.stem(w) === stem)) {
          score += 10;
          kwMatched = true;
        }

        if (docCategory.includes(kw) || docType.includes(kw)) {
          score += 9;
          kwMatched = true;
        }

        if (docAuthor.includes(kw)) {
          score += 8;
          kwMatched = true;
        }

        if (docSummary.includes(kw)) {
          score += 5;
          kwMatched = true;
        }

        if (docText.includes(kw)) {
          score += 4;
          kwMatched = true;
        } else if (searchIndex.some((idx) => idx === kw || idx === stem)) {
          score += 3;
          kwMatched = true;
        }

        if (kwMatched) matchedCount++;
      }

      // If multi-word query matched zero original terms, skip
      if (rawKeywords.length >= 2 && matchedCount === 0) {
        continue;
      }

      // 3. Dense Vector Cosine Similarity across document chunks (UC12 step 3)
      const chunks = doc.chunks && doc.chunks.length > 0
        ? doc.chunks
        : [{ text: docText, chunkIndex: 0, embedding: this.generateEmbeddingVector(docText) }];

      let maxTermHits = 0;

      for (const ch of chunks) {
        const cText = this.cleanText(ch.text || '');
        if (!cText) continue;

        // Calculate chunk embedding if not already cached
        const chVec = ch.embedding && ch.embedding.length > 0
          ? ch.embedding
          : this.generateEmbeddingVector(cText);

        const sim = this.cosineSimilarity(queryVector, chVec);
        if (sim > maxCosine) {
          maxCosine = sim;
        }

        // Snippet term density
        const sentences = cText.split(/[.\n]+/).map((s) => s.trim()).filter((s) => s.length > 10);
        for (const s of sentences) {
          const sLower = s.toLowerCase();
          let hits = 0;
          for (const kw of rawKeywords) {
            if (sLower.includes(kw)) hits++;
          }
          if (hits > maxTermHits) {
            maxTermHits = hits;
            bestSnippet = s;
            bestChunkText = cText;
          }
        }
      }

      // Add Vector Cosine score (scaled to 15 points)
      score += maxCosine * 15;

      // Coverage multiplier
      const coverage = matchedCount / rawKeywords.length;
      score = score * (0.6 + 0.6 * coverage);

      if (!bestSnippet && docText.length > 0) {
        const firstKw = rawKeywords.find((kw) => docText.includes(kw));
        if (firstKw) {
          const idx = docText.indexOf(firstKw);
          const start = Math.max(0, idx - 40);
          const end = Math.min(docText.length, idx + 120);
          bestSnippet = `...${docText.substring(start, end)}...`;
        } else {
          bestSnippet = docText.substring(0, 140) + '...';
        }
      }

      if (score >= 3.5 || maxCosine > 0.25) {
        results.push({
          document: doc,
          score: Math.round(score * 10) / 10,
          cosineSim: Math.round(maxCosine * 100) / 100,
          matchingSnippet: bestSnippet.length > 180 ? `${bestSnippet.substring(0, 180)}...` : bestSnippet,
          matchedChunk: bestChunkText || bestSnippet,
        });
      }
    }

    results.sort((a, b) => b.score - a.score);
    return results;
  }

  /**
   * UC13: Ask AI Assistant Grounded Question using RAG Pipeline
   * Retrieves relevant chunks, formats context, and synthesizes factual answer
   * @param {string} question User question
   * @param {Array<object>} documents List of Document model objects
   * @returns {Promise<{answer: string, sourceDocument: object|null, sources: Array<{id: string, name: string, category: string}>, confidence: number}>}
   */
  static async answerQuestion(question, documents) {
    if (!documents || documents.length === 0) {
      return {
        answer: 'There are no documents in this library yet, so there is nothing to answer from.',
        sourceDocument: null,
        sources: [],
        confidence: 0,
      };
    }

    const qLower = question.toLowerCase().trim();

    // UC13 Alternative Flow 1.a: Advice outside scope guard
    const adviceKeywords = ['medical advice', 'prescribe', 'diagnose', 'tax advice', 'legal counsel', 'investment advice'];
    if (adviceKeywords.some((ak) => qLower.includes(ak))) {
      return {
        answer: 'I cannot provide legal, medical, tax or financial advice. I can only offer factual information found directly in your verified DocSphereAI documents.',
        sourceDocument: null,
        sources: [],
        confidence: 0,
      };
    }

    // Step 1: Semantic & Vector Retrieval (Find top relevant chunks)
    const ranked = this.search(question, documents);

    // UC13 Alternative Flow 3.a: No relevant information found (honest refusal instead of hallucinating)
    if (ranked.length === 0 || ranked[0].score < 5.5) {
      return {
        answer: 'I searched through your uploaded documents, but could not find any information answering this question. I can only answer from your verified documents rather than guessing.',
        sourceDocument: null,
        sources: [],
        confidence: 0,
      };
    }

    const topMatch = ranked[0];
    const topDoc = topMatch.document;
    const topChunkText = topMatch.matchedChunk || topMatch.matchingSnippet;

    const sources = ranked.slice(0, 3).map((r) => ({
      id: r.document._id.toString(),
      name: r.document.name,
      category: r.document.category,
    }));

    // Step 2: RAG Generation
    // Path A: If GEMINI_API_KEY is configured, call Google Gemini 1.5 Flash
    if (process.env.GEMINI_API_KEY) {
      try {
        const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
        const model = genAI.getGenerativeModel({ model: 'gemini-1.5-flash' });

        const contextBlocks = ranked.slice(0, 3).map((r, i) => {
          return `[Source ${i + 1}: "${r.document.name}" (${r.document.category} - ${r.document.type})]\n${r.matchedChunk}`;
        }).join('\n\n');

        const prompt = `You are DocSphereAI Assistant, a personal document assistant.
Answer the user's question accurately using ONLY the document chunks provided below.
Rules:
- Ground your answer strictly on the provided context.
- Mention the source document name.
- If the question cannot be answered from the chunks, state clearly that the answer is not in the documents.
- Keep the response concise and helpful.

Document Context:
${contextBlocks}

User Question: ${question}

Answer:`;

        const result = await model.generateContent(prompt);
        const aiResponseText = result.response.text();

        return {
          answer: aiResponseText.trim(),
          sourceDocument: topDoc,
          sources,
          confidence: Math.min(100, Math.round(topMatch.score * 10)),
        };
      } catch (geminiError) {
        console.warn('[Gemini RAG Warning, falling back to extractive synthesis]:', geminiError.message);
      }
    }

    // Path B: Grounded Dynamic RAG Extraction (No hardcoded topics)
    // Synthesizes answer directly from the retrieved chunk content and question intent
    let synthesizedAnswer = '';
    const expiryDate = topDoc.expiry ? new Date(topDoc.expiry).toLocaleDateString() : null;

    if (qLower.includes('expire') || qLower.includes('expiry') || qLower.includes('valid until') || qLower.includes('when does')) {
      if (expiryDate) {
        const daysLeft = Math.round((new Date(topDoc.expiry).getTime() - Date.now()) / (1000 * 3600 * 24));
        synthesizedAnswer = `According to your ${topDoc.name} record (issued by ${topDoc.author || 'authority'}), it is valid until ${expiryDate} (${daysLeft > 0 ? `${daysLeft} days remaining` : 'already expired'}).`;
      } else {
        synthesizedAnswer = `According to your document "${topDoc.name}", no specific expiration date is recorded: ${topMatch.matchingSnippet}`;
      }
    } else {
      // Dynamic RAG extraction directly from top chunk
      synthesizedAnswer = `According to your verified document "${topDoc.name}" (${topDoc.category} · ${topDoc.type}):\n\n${topMatch.matchingSnippet}`;
    }

    return {
      answer: synthesizedAnswer,
      sourceDocument: topDoc,
      sources,
      confidence: Math.min(100, Math.round(topMatch.score * 10)),
    };
  }
}

module.exports = SearchService;



