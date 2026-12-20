// Structured Facts Extraction and Storage Service (UC06, UC08, UC11)
const DocumentFact = require('../models/DocumentFact');
const Chunk = require('../models/Chunk');
const ChunkingService = require('./chunkingService');
const VerificationService = require('./verificationService');

class FactsService {
  /**
   * Extracts and syncs structured facts from a document and its chunks
   * @param {object} doc Document instance
   * @param {Array<object>} [chunks] Saved Chunk instances (fetches if omitted)
   * @param {'ocr' | 'user_edit'} source
   */
  static async syncDocumentFacts(doc, chunks = null, source = 'ocr') {
    if (!doc) return [];
    if (!chunks || chunks.length === 0 || !chunks[0]._id) {
      const dbChunks = await Chunk.find({ docId: doc._id, docVersion: doc.docVersion || 1, chunkKind: { $ne: 'document_summary' } }, '_id pageNo textOriginal');
      if (dbChunks && dbChunks.length > 0) {
        chunks = dbChunks;
      } else if (!chunks || chunks.length === 0) {
        return [];
      }
    }

    const factsToSave = [];
    const textLower = (doc.text || '').toLowerCase();
    const docVersion = doc.docVersion || 1;

    // Helper to find parent chunk that genuinely contains the evidence (never return an unrelated chunk)
    function findSupportingChunk(str) {
      if (!str || str.length < 2) return null;
      const needle = ChunkingService.normalizeText(str).toLowerCase();
      for (const ch of chunks) {
        const hay = ChunkingService.normalizeText(ch.textOriginal || '').toLowerCase();
        if (hay.includes(needle)) {
          return ch;
        }
      }
      return null;
    }

    function findSupportingChunkForDate(isoDateStr) {
      const direct = findSupportingChunk(isoDateStr);
      if (direct) return direct;
      for (const ch of chunks) {
        const dates = VerificationService.extractAndNormalizeDates(ch.textOriginal || '');
        if (dates.includes(isoDateStr)) return ch;
      }
      return null;
    }

    // 1. Expiry Date Fact
    if (doc.expiry) {
      const expiryStr = new Date(doc.expiry).toISOString().split('T')[0];
      const supportingChunk = findSupportingChunkForDate(expiryStr);
      if (supportingChunk) {
        factsToSave.push({
          userId: doc.userId,
          docId: doc._id,
          docVersion,
          fieldName: 'expiry_date',
          value: expiryStr,
          normalizedValue: expiryStr,
          pageNo: supportingChunk.pageNo || 1,
          sourceQuote: supportingChunk.textOriginal.slice(0, 140),
          sourceChunkId: supportingChunk._id,
          source,
        });
      }
    }

    // 2. Issuing Authority Fact
    if (doc.author && doc.author.trim().length > 1) {
      const supportingChunk = findSupportingChunk(doc.author);
      if (supportingChunk) {
        factsToSave.push({
          userId: doc.userId,
          docId: doc._id,
          docVersion,
          fieldName: 'issuing_authority',
          value: doc.author.trim(),
          normalizedValue: ChunkingService.normalizeText(doc.author),
          pageNo: supportingChunk.pageNo || 1,
          sourceQuote: supportingChunk.textOriginal.slice(0, 140),
          sourceChunkId: supportingChunk._id,
          source,
        });
      }
    }

    // 3. Regex Pattern Extraction (GPA, CNIC, Passport IDs) — only when supported by an actual chunk
    const gpaMatch = textLower.match(/(?:gpa|cgpa)\s*(?:is|:)?\s*([0-4]\.\d{1,2})/i);
    if (gpaMatch) {
      const gpaVal = gpaMatch[1];
      const supportingChunk = findSupportingChunk(gpaMatch[0]);
      if (supportingChunk) {
        factsToSave.push({
          userId: doc.userId,
          docId: doc._id,
          docVersion,
          fieldName: 'gpa',
          value: gpaVal,
          normalizedValue: gpaVal,
          pageNo: supportingChunk.pageNo || 1,
          sourceQuote: gpaMatch[0],
          sourceChunkId: supportingChunk._id,
          source,
        });
      }
    }

    const cnicMatch = (doc.text || '').match(/\b\d{5}-\d{7}-\d{1}\b/);
    if (cnicMatch) {
      const cnicVal = cnicMatch[0];
      const supportingChunk = findSupportingChunk(cnicVal);
      if (supportingChunk) {
        factsToSave.push({
          userId: doc.userId,
          docId: doc._id,
          docVersion,
          fieldName: 'cnic_number',
          value: cnicVal,
          normalizedValue: cnicVal.replace(/-/g, ''),
          pageNo: supportingChunk.pageNo || 1,
          sourceQuote: cnicVal,
          sourceChunkId: supportingChunk._id,
          source,
        });
      }
    }

    const passportMatch = (doc.text || '').match(/\b[A-Z]\d{7,8}\b/i);
    if (passportMatch) {
      const passVal = passportMatch[0].toUpperCase();
      const supportingChunk = findSupportingChunk(passVal);
      if (supportingChunk) {
        factsToSave.push({
          userId: doc.userId,
          docId: doc._id,
          docVersion,
          fieldName: 'passport_number',
          value: passVal,
          normalizedValue: passVal,
          pageNo: supportingChunk.pageNo || 1,
          sourceQuote: passVal,
          sourceChunkId: supportingChunk._id,
          source,
        });
      }
    }

    // Remove previous facts for this document
    await DocumentFact.deleteMany({ docId: doc._id, userId: doc.userId });

    if (factsToSave.length > 0) {
      await DocumentFact.insertMany(factsToSave);
    }

    return factsToSave;
  }

  /**
   * Queries structured facts store by fieldName and verifies against chunk text.
   * If docHint is provided, selects the fact belonging to the matching document.
   * @param {string} userId
   * @param {string} fieldName
   * @param {string} [docHint] Optional document name/type keyword hint (e.g. 'passport')
   * @returns {Promise<object|null>} Verified fact or null
   */
  static async queryVerifiedFact(userId, fieldName, docHint = null) {
    const facts = await DocumentFact.find({
      userId,
      fieldName,
    })
      .populate('docId')
      .populate('sourceChunkId')
      .lean();

    if (!facts || facts.length === 0) return null;

    const validFacts = facts.filter((f) => {
      if (!f.docId || f.docId.deleted || f.docId.hidden) return false;
      if (f.docVersion && f.docId.docVersion && f.docVersion !== f.docId.docVersion) return false;
      return true;
    });
    if (validFacts.length === 0) return null;

    let targetFact = validFacts[0];
    if (docHint) {
      const hintLower = docHint.toLowerCase();
      const matched = validFacts.find((f) => {
        const name = (f.docId.name || '').toLowerCase();
        const type = (f.docId.type || '').toLowerCase();
        const cat = (f.docId.category || '').toLowerCase();
        return name.includes(hintLower) || type.includes(hintLower) || cat.includes(hintLower);
      });

      if (matched) {
        targetFact = matched;
      } else if (validFacts.length > 1) {
        // Ambiguous doc hint across multiple facts; let hybrid retrieval rank the exact chunk
        return null;
      }
    }

    const fact = targetFact;

    // Mandatory verification of the fact against an actual source chunk
    if (!fact.sourceChunkId || !fact.sourceChunkId.textOriginal) {
      return null;
    }
    const chunkText = fact.sourceChunkId.textOriginal;
    const quoteNormalized = ChunkingService.normalizeText(fact.sourceQuote).toLowerCase();
    const chunkNormalized = ChunkingService.normalizeText(chunkText).toLowerCase();

    if (!quoteNormalized || !chunkNormalized.includes(quoteNormalized)) {
      console.warn('[FactsService] Fact verification failed.');
      return null;
    }

    return fact;
  }
}

module.exports = FactsService;
