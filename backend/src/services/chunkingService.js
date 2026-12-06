// Page-Aware & Structure-Aware Document Chunking Service (UC08)
const natural = require('natural');
const ragConfig = require('../config/ragConfig');

const tokenizer = new natural.WordTokenizer();

class ChunkingService {
  /**
   * Normalizes text using Unicode NFKC, maps Eastern Arabic/Urdu numerals to Western,
   * collapses repeated whitespace, and normalizes common Urdu letter variants.
   * @param {string} text Raw text
   * @returns {string} Normalized string
   */
  static normalizeText(text) {
    if (!text) return '';
    let norm = text.normalize('NFKC');

    // Eastern Arabic / Urdu numerals to Western digits: ۰۱۲۳۴۵۶۷۸۹ -> 0123456789
    const urduDigits = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];
    for (let i = 0; i < 10; i++) {
      norm = norm.replaceAll(urduDigits[i], String(i));
    }

    // Common Urdu character variant canonicalization
    norm = norm
      .replace(/[\u0643\u06AA]/g, '\u06A9') // Arabic Kaf variants -> Urdu Keheh
      .replace(/[\u064A\u0649]/g, '\u06CC') // Arabic Yeh variants -> Urdu Yeh
      .replace(/[\u06C1\u0629]/g, '\u06C1') // Heh Goal / Teh Marbuta
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F\uFFFD]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    return norm;
  }

  /**
   * Detects primary language of text (Urdu script vs Latin/English)
   * @param {string} text
   * @returns {'ur' | 'en' | 'mixed'}
   */
  static detectLanguage(text) {
    if (!text) return 'en';
    const urduChars = (text.match(/[\u0600-\u06FF]/g) || []).length;
    const totalChars = text.replace(/\s+/g, '').length;
    if (totalChars === 0) return 'en';
    const ratio = urduChars / totalChars;
    if (ratio > 0.4) return 'ur';
    if (ratio > 0.1) return 'mixed';
    return 'en';
  }

  /**
   * Chunks a document into page-aware structural chunks.
   * Preserves key-value pairs (e.g. "Name : Muzammil") and table rows.
   * Prepends a lightweight context header to each chunk.
   *
   * @param {object} doc Parent document record { _id, userId, name, type, category, docVersion, text, ocrConfidence }
   * @param {Array<{pageNo: number, text: string}>} [pages] Optional explicit page-split array
   * @returns {Array<object>} Array of chunk objects ready for embedding
   */
  static createChunks(doc, pages = null) {
    const rawText = doc.text || '';
    if (!rawText.trim()) return [];

    const effectivePages = pages && pages.length > 0
      ? pages
      : [{ pageNo: 1, text: rawText }];

    const chunks = [];
    let globalChunkIndex = 0;
    const maxChars = ragConfig.chunking.chunkSizeChars;
    const overlapChars = ragConfig.chunking.chunkOverlapChars;

    for (const page of effectivePages) {
      const pageText = page.text || '';
      if (!pageText.trim()) continue;

      // Split into structural blocks (preserving key-value pairs and paragraphs)
      const lines = pageText.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0);
      let currentChunkText = '';
      let charStart = 0;

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];

        if (currentChunkText.length + line.length > maxChars && currentChunkText.length > ragConfig.chunking.minChunkChars) {
          const original = currentChunkText.trim();
          const normalized = this.normalizeText(original);
          const lang = this.detectLanguage(original);

          // Extract token keywords for BM25 hybrid matching
          const tokens = tokenizer.tokenize(normalized.toLowerCase()) || [];
          const keywords = Array.from(new Set(tokens.filter((t) => t.length > 2)));

          // Context Header (used for semantic injection, never returned as verbatim citation quote)
          const contextHeader = `[Document: "${doc.name}" | Type: ${doc.type || 'Document'} | Category: ${doc.category || 'General'} | Page: ${page.pageNo}]`;

          chunks.push({
            userId: doc.userId,
            docId: doc._id,
            docVersion: doc.docVersion || 1,
            docName: doc.name,
            docType: doc.type || 'Document',
            category: doc.category || 'General',
            hidden: doc.hidden || false,
            deleted: doc.deleted || false,
            chunkIndex: globalChunkIndex++,
            pageNo: page.pageNo,
            charStart,
            charEnd: charStart + original.length,
            textOriginal: original,
            textNormalized: normalized,
            contextHeader,
            language: lang,
            ocrConfidence: doc.ocrConfidence || 100,
            keywords: keywords.slice(0, 25),
            embeddingModel: ragConfig.embedding.model,
            embeddingDim: ragConfig.embedding.dimension,
            embedding: [], // Will be populated by embedding provider
          });

          // Overlap: retain tail portion for continuity
          const overlapText = currentChunkText.slice(-overlapChars);
          currentChunkText = overlapText ? `${overlapText} ${line}` : line;
          charStart += original.length - overlapChars;
        } else {
          currentChunkText = currentChunkText ? `${currentChunkText}\n${line}` : line;
        }
      }

      if (currentChunkText.trim().length >= ragConfig.chunking.minChunkChars || (chunks.length === 0 && currentChunkText.trim().length > 0)) {
        const original = currentChunkText.trim();
        const normalized = this.normalizeText(original);
        const lang = this.detectLanguage(original);
        const tokens = tokenizer.tokenize(normalized.toLowerCase()) || [];
        const keywords = Array.from(new Set(tokens.filter((t) => t.length > 2)));
        const contextHeader = `[Document: "${doc.name}" | Type: ${doc.type || 'Document'} | Category: ${doc.category || 'General'} | Page: ${page.pageNo}]`;

        chunks.push({
          userId: doc.userId,
          docId: doc._id,
          docVersion: doc.docVersion || 1,
          docName: doc.name,
          docType: doc.type || 'Document',
          category: doc.category || 'General',
          hidden: doc.hidden || false,
          deleted: doc.deleted || false,
          chunkIndex: globalChunkIndex++,
          pageNo: page.pageNo,
          charStart,
          charEnd: charStart + original.length,
          textOriginal: original,
          textNormalized: normalized,
          contextHeader,
          language: lang,
          ocrConfidence: doc.ocrConfidence || 100,
          keywords: keywords.slice(0, 25),
          embeddingModel: ragConfig.embedding.model,
          embeddingDim: ragConfig.embedding.dimension,
          embedding: [],
        });
      }
    }

    return chunks;
  }

  /**
   * Builds the text used only for embedding. The original text remains unchanged
   * for citations and verification. Metadata and page context improve classification.
   */
  static buildEmbeddingText(chunk) {
    const context = [
      `Document: ${chunk.docName || 'Document'}`,
      `Category: ${chunk.category || 'Other'}`,
      `Type: ${chunk.docType || 'Document'}`,
      `Page: ${chunk.pageNo || 1}`,
    ].join(' | ');
    return `${context}\n${chunk.textOriginal || ''}`;
  }
}

module.exports = ChunkingService;
