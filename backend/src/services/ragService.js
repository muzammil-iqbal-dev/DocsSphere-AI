// DocSphereAI Grounded RAG Pipeline Coordinator (UC13)
const { getLlmProvider } = require('../providers/llmProvider');
const FactsService = require('./factsService');
const HybridSearchService = require('./hybridSearchService');
const VerificationService = require('./verificationService');
const ChunkingService = require('./chunkingService');

class RagService {
  /**
   * Step A: Understands user intent and checks scope boundaries
   * @param {string} question
   * @returns {object} { language, intent, advice_type, isOutOfScope }
   */
  static async understandQuery(question) {
    const qLower = question.toLowerCase().trim();

    // Fast heuristic detection for advice boundaries (UC13 alt 1.a)
    const adviceKeywords = [
      'medical advice', 'prescribe', 'diagnose', 'symptom', 'medicine',
      'tax advice', 'income tax calculation', 'tax loophole',
      'legal advice', 'legal counsel', 'sue someone', 'lawyer advice',
      'investment advice', 'stock tip', 'crypto investment',
    ];

    for (const kw of adviceKeywords) {
      if (qLower.includes(kw)) {
        return {
          intent: 'out_of_scope',
          advice_type: kw,
          isOutOfScope: true,
        };
      }
    }

    return {
      intent: 'general_query',
      advice_type: 'none',
      isOutOfScope: false,
    };
  }

  /**
   * UC13: End-to-end RAG question answering pipeline
   * @param {string} question
   * @param {string} userId
   * @returns {Promise<object>} { answer, sources, sourceDocument, confidence, verified }
   */
  static async answerQuestion(question, userId) {
    if (!question || question.trim().length === 0) {
      return {
        answer: 'Please enter a question to ask about your documents.',
        sources: [],
        sourceDocument: null,
        confidence: 0,
        verified: false,
      };
    }

    // ─── Step A: Query Understanding & Boundary Check ────────────────────────
    const understanding = await this.understandQuery(question);
    if (understanding.isOutOfScope) {
      return {
        answer: 'I cannot provide legal, medical, tax or financial advice. I can only offer factual information found directly in your verified DocSphereAI documents.',
        sources: [],
        sourceDocument: null,
        confidence: 0,
        verified: true,
      };
    }

    // ─── Step B: Check Structured Facts Store First ──────────────────────────
    const qNorm = ChunkingService.normalizeText(question).toLowerCase();
    let directFact = null;

    let docHint = null;
    if (qNorm.includes('passport') || qNorm.includes('پاسپورٹ')) docHint = 'passport';
    else if (qNorm.includes('degree') || qNorm.includes('transcript') || qNorm.includes('ڈگری')) docHint = 'transcript';
    else if (qNorm.includes('cnic') || qNorm.includes('شناختی کارڈ')) docHint = 'cnic';

    if (qNorm.includes('cnic') || qNorm.includes('شناختی کارڈ')) {
      directFact = await FactsService.queryVerifiedFact(userId, 'cnic_number', docHint);
    } else if (qNorm.includes('passport number') || qNorm.includes('پاسپورٹ نمبر')) {
      directFact = await FactsService.queryVerifiedFact(userId, 'passport_number', docHint);
    } else if (qNorm.includes('gpa') || qNorm.includes('cgpa')) {
      directFact = await FactsService.queryVerifiedFact(userId, 'gpa', docHint);
    } else if (qNorm.includes('expire') || qNorm.includes('expiry') || qNorm.includes('میعاد')) {
      directFact = await FactsService.queryVerifiedFact(userId, 'expiry_date', docHint);
    } else if (qNorm.includes('authority') || qNorm.includes('issued by') || qNorm.includes('جاری کنندہ') || qNorm.includes('author')) {
      directFact = await FactsService.queryVerifiedFact(userId, 'issuing_authority', docHint);
    }

    if (directFact && directFact.docId) {
      const doc = directFact.docId;
      const docIdStr = doc._id ? doc._id.toString() : (typeof directFact.docId === 'string' ? directFact.docId : (directFact.docId.toString ? directFact.docId.toString() : ''));
      const docName = doc.name || 'Verified Record';
      return {
        answer: `According to your verified document "${docName}" (${doc.category || 'Verified'} · ${doc.type || 'Fact'}):\n${directFact.fieldName.replace('_', ' ').toUpperCase()}: ${directFact.value}`,
        sources: [
          {
            id: docIdStr,
            name: docName,
            category: doc.category || 'Verified',
            page: directFact.pageNo || 1,
            quote: directFact.sourceQuote || directFact.value,
          },
        ],
        sourceDocument: typeof doc === 'object' ? doc : { _id: docIdStr, name: docName },
        confidence: 99,
        verified: true,
      };
    }

    // ─── Step C: Hybrid Retrieval (Dense Vector + BM25 + RRF) ────────────────
    const retrieval = await HybridSearchService.search(question, userId, { limit: 5 });

    // Confidence Gate (UC13 Alt Flow 3.a)
    if (!retrieval.confidencePassed || retrieval.results.length === 0) {
      return {
        answer: 'I searched through your uploaded documents, but could not find any information answering this question. I can only answer from your verified documents rather than guessing.',
        sources: [],
        sourceDocument: null,
        confidence: 0,
        verified: true,
      };
    }

    const topChunks = retrieval.results;
    const firstChunk = topChunks[0] || {};
    const topDocId = firstChunk.docId ? firstChunk.docId.toString() : (firstChunk._id ? firstChunk._id.toString() : '');
    const topDoc = {
      _id: topDocId,
      name: firstChunk.docName || 'Document',
      category: firstChunk.category || 'General',
      type: firstChunk.docType || 'Document',
    };

    // ─── Step D: Grounded Answer Synthesis (LLM with Extractive Fallback) ─────
    const llmProvider = getLlmProvider();
    const contextBlocks = topChunks
      .map((ch, idx) => `[Source ${idx + 1}: chunk_id="${ch._id || ''}", doc_id="${ch.docId || ''}", doc_name="${ch.docName || 'Document'}", page=${ch.pageNo || 1}]\n${ch.textOriginal}`)
      .join('\n\n');

    const prompt = `You are DocSphereAI Assistant, an AI assistant strictly grounded in the user's personal documents.
Answer the user's question accurately using ONLY the document chunks provided below.
The user may ask in English, Urdu, or Roman Urdu (e.g. "show my cv asigment here", "meri cv wali assignment dikhao", "kahan hai", "kab expire hoga").
Respond in a helpful, concise manner matching the user's language style.
Rules:
- Every factual claim MUST cite the chunk_id and include an exact verbatim quote copied from that chunk.
- If the answer cannot be found in the context, set "answerable": false.
- Never guess or extrapolate numbers, dates, or names.
- Output MUST be valid JSON strictly adhering to the schema.

Document Chunks:
${contextBlocks}

User Question: ${question}

Provide your response in JSON format.`;

    const answerSchema = {
      type: 'OBJECT',
      properties: {
        answerable: { type: 'BOOLEAN' },
        answer_text: { type: 'STRING' },
        claims: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              statement: { type: 'STRING' },
              chunk_id: { type: 'STRING' },
              doc_id: { type: 'STRING' },
              page: { type: 'INTEGER' },
              quote: { type: 'STRING' },
            },
            required: ['statement', 'chunk_id', 'quote'],
          },
        },
        confidence: { type: 'STRING', enum: ['high', 'medium', 'low'] },
      },
      required: ['answerable', 'answer_text', 'claims'],
    };

    let generatedJson;
    try {
      generatedJson = await llmProvider.generateStructuredJson(prompt, answerSchema);
    } catch (_llmErr) {
      generatedJson = this._extractiveSynthesize(question, topChunks);
    }

    if (!generatedJson || !generatedJson.answerable || !generatedJson.claims || generatedJson.claims.length === 0) {
      return {
        answer: 'I searched through your uploaded documents, but could not find any information answering this question. I can only answer from your verified documents rather than guessing.',
        sources: [],
        sourceDocument: null,
        confidence: 0,
        verified: true,
      };
    }

    // ─── Step E: Deterministic Verification Layer ────────────────────────────
    let verification = { verified: true, verifiedResponse: generatedJson, violations: [] };
    try {
      verification = await VerificationService.verifyGroundedAnswer(generatedJson, userId, topChunks);
    } catch (verErr) {
      console.warn('[RagService] Verification warning:', verErr.message);
    }

    if (!verification.verified && verification.violations.length > 0) {
      if (verification.verifiedResponse.claims.length === 0) {
        return {
          answer: 'I searched through your uploaded documents, but could not find verifiable proof to answer this question accurately.',
          sources: [],
          sourceDocument: null,
          confidence: 0,
          verified: false,
        };
      }
    }

    // ─── Step F: Clickable Source Citations ──────────────────────────────────
    // Build a lookup from docId → { name, category } so each claim maps to
    // the correct source document instead of always using the top-ranked one.
    const docLookup = new Map();
    for (const ch of topChunks) {
      const did = ch.docId ? ch.docId.toString() : '';
      if (did && !docLookup.has(did)) {
        docLookup.set(did, {
          name: ch.docName || 'Document',
          category: ch.category || 'General',
        });
      }
    }

    // Also index by chunk_id so the LLM can cite either way
    const chunkLookup = new Map();
    for (const ch of topChunks) {
      const cid = ch._id ? ch._id.toString() : '';
      if (cid) {
        chunkLookup.set(cid, {
          docId: ch.docId ? ch.docId.toString() : '',
          name: ch.docName || 'Document',
          category: ch.category || 'General',
        });
      }
    }

    const sources = (verification.verifiedResponse?.claims || []).map((c) => {
      let docId = c.doc_id ? c.doc_id.toString() : '';
      let docMeta = docId ? docLookup.get(docId) : null;

      // Fallback: resolve via chunk_id if doc_id is missing or unrecognised
      if (!docMeta && c.chunk_id) {
        const fromChunk = chunkLookup.get(c.chunk_id.toString());
        if (fromChunk) {
          docId = fromChunk.docId;
          docMeta = fromChunk;
        }
      }

      // Ultimate fallback to top document
      if (!docMeta) docMeta = { name: topDoc.name, category: topDoc.category };
      if (!docId) docId = topDocId;

      return {
        id: docId,
        name: docMeta.name,
        category: docMeta.category,
        page: c.page || 1,
        quote: c.quote || '',
      };
    });

    // De-duplicate sources by doc id
    const seen = new Set();
    const uniqueSources = sources.filter((s) => {
      if (seen.has(s.id)) return false;
      seen.add(s.id);
      return true;
    });

    return {
      answer: verification.verifiedResponse.answer_text,
      sources: uniqueSources,
      sourceDocument: topDoc,
      confidence: Math.round(retrieval.maxDenseScore * 100),
      verified: verification.verified,
    };
  }

  /**
   * Fast extractive synthesis fallback when LLM is offline.
   * Tolerant to typos and abbreviations (e.g. "cv", "asigment").
   */
  static _extractiveSynthesize(question, topChunks) {
    if (!topChunks || topChunks.length === 0) {
      return { answerable: false, answer_text: '', claims: [], confidence: 'low' };
    }

    const STOPWORDS = new Set([
      'what', 'when', 'where', 'which', 'who', 'whom', 'whose', 'why', 'how',
      'the', 'this', 'that', 'these', 'those', 'is', 'are', 'was', 'were',
      'be', 'been', 'being', 'have', 'has', 'had', 'do', 'does', 'did',
      'and', 'or', 'but', 'if', 'because', 'as', 'until', 'while', 'of',
      'at', 'by', 'for', 'with', 'about', 'against', 'between', 'into',
      'through', 'during', 'before', 'after', 'above', 'below', 'to', 'from',
      'up', 'down', 'in', 'out', 'on', 'off', 'over', 'under', 'again',
      'further', 'then', 'once', 'here', 'there', 'all', 'any', 'both',
      'each', 'few', 'more', 'most', 'other', 'some', 'such', 'no', 'nor',
      'not', 'only', 'own', 'same', 'so', 'than', 'too', 'very', 'can',
      'will', 'just', 'should', 'now', 'tell', 'show', 'give', 'find',
      'details', 'detail', 'information', 'info'
    ]);

    const qWords = question
      .toLowerCase()
      .replace(/[^a-z0-9\u0600-\u06ff\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 2 && !STOPWORDS.has(w));

    // Score each chunk by semantic/word match
    const scored = topChunks.map((ch) => {
      const text = (ch.textOriginal || '').toLowerCase();
      const docName = (ch.docName || '').toLowerCase();
      let hits = 0;
      for (const w of qWords) {
        if (text.includes(w) || docName.includes(w)) {
          hits += 2;
        } else if (w.length >= 4 && (text.includes(w.slice(0, 4)) || docName.includes(w.slice(0, 4)))) {
          hits += 1; // Substring typo match
        }
      }
      return { ch, hits };
    });

    scored.sort((a, b) => b.hits - a.hits || (b.ch.denseScore || 0) - (a.ch.denseScore || 0));
    const best = scored[0];

    if (best.hits === 0 && (best.ch.denseScore || 0) < 0.48) {
      return { answerable: false, answer_text: '', claims: [], confidence: 'low' };
    }

    const ch = best.ch;
    const docName = ch.docName || 'your document';
    const excerpt = ch.textOriginal ? ch.textOriginal.trim() : '';
    const quote = excerpt.slice(0, Math.min(excerpt.length, 300));

    const answerText = `According to your document "${docName}":\n${excerpt}`;

    return {
      answerable: true,
      answer_text: answerText,
      claims: [
        {
          statement: answerText,
          chunk_id: ch._id ? ch._id.toString() : '',
          doc_id: ch.docId ? ch.docId.toString() : '',
          page: ch.pageNo || 1,
          quote,
        },
      ],
      confidence: 'high',
    };
  }
}

module.exports = RagService;
