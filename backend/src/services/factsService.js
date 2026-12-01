// Structured Facts Extraction and Storage Service (UC06, UC08, UC11)
const DocumentFact = require('../models/DocumentFact');
const Chunk = require('../models/Chunk');
const ChunkingService = require('./chunkingService');

class FactsService {
  /**
   * Extracts and syncs structured facts from a document and its chunks
   * @param {object} doc Document instance
   * @param {Array<object>} [chunks] Saved Chunk instances (fetches if omitted)
   * @param {'ocr' | 'user_edit'} source
   */
  static async syncDocumentFacts(doc, chunks = null, source = 'ocr') {
    if (!doc) return [];
    if (!chunks || chunks.length === 0) {
      chunks = await Chunk.find({ docId: doc._id, docVersion: doc.docVersion || 1 });
      if (!chunks || chunks.length === 0) return [];
    }

    const factsToSave = [];
    const textLower = (doc.text || '').toLowerCase();
    const docVersion = doc.docVersion || 1;

    // Helper to find parent chunk and exact quote
    function findSupportingChunk(str) {
      if (!str || str.length < 2) return null;
      for (const ch of chunks) {
        if ((ch.textOriginal || '').toLowerCase().includes(str.toLowerCase())) {
          return ch;
        }
      }
      return chunks[0] || null;
    }

    // 1. Expiry Date Fact
    if (doc.expiry) {
      const expiryStr = new Date(doc.expiry).toISOString().split('T')[0];
      const supportingChunk = findSupportingChunk(expiryStr) || chunks[0];
      factsToSave.push({
        userId: doc.userId,
        docId: doc._id,
        docVersion,
        fieldName: 'expiry_date',
        value: expiryStr,
        normalizedValue: expiryStr,
        pageNo: supportingChunk ? supportingChunk.pageNo : 1,
        sourceQuote: supportingChunk ? supportingChunk.textOriginal.slice(0, 100) : expiryStr,
        sourceChunkId: supportingChunk ? supportingChunk._id : null,
        source,
      });
    }

    // 2. Issuing Authority Fact
    if (doc.author && doc.author.trim().length > 1) {
      const supportingChunk = findSupportingChunk(doc.author) || chunks[0];
      factsToSave.push({
        userId: doc.userId,
        docId: doc._id,
        docVersion,
        fieldName: 'issuing_authority',
        value: doc.author.trim(),
        normalizedValue: ChunkingService.normalizeText(doc.author),
        pageNo: supportingChunk ? supportingChunk.pageNo : 1,
        sourceQuote: supportingChunk ? supportingChunk.textOriginal.slice(0, 100) : doc.author,
        sourceChunkId: supportingChunk ? supportingChunk._id : null,
        source,
      });
    }

    // 3. Document Type & Category
    factsToSave.push({
      userId: doc.userId,
      docId: doc._id,
      docVersion,
      fieldName: 'document_type',
      value: doc.type || 'Document',
      normalizedValue: ChunkingService.normalizeText(doc.type || 'Document'),
      pageNo: 1,
      sourceQuote: `Document: ${doc.name} (${doc.type})`,
      sourceChunkId: chunks[0] ? chunks[0]._id : null,
      source,
    });

    // 4. Regex Pattern Extraction (GPA, CNIC, Passport IDs)
    // GPA (e.g., GPA 3.89 or CGPA: 3.5)
    const gpaMatch = textLower.match(/(?:gpa|cgpa)\s*(?:is|:)?\s*([0-4]\.\d{1,2})/i);
    if (gpaMatch) {
      const gpaVal = gpaMatch[1];
      const supportingChunk = findSupportingChunk(gpaMatch[0]) || chunks[0];
      factsToSave.push({
        userId: doc.userId,
        docId: doc._id,
        docVersion,
        fieldName: 'gpa',
        value: gpaVal,
        normalizedValue: gpaVal,
        pageNo: supportingChunk ? supportingChunk.pageNo : 1,
        sourceQuote: gpaMatch[0],
        sourceChunkId: supportingChunk ? supportingChunk._id : null,
        source,
      });
    }

    // CNIC format (e.g. 12345-1234567-1 or 13 digits)
    const cnicMatch = doc.text.match(/\b\d{5}-\d{7}-\d{1}\b/);
    if (cnicMatch) {
      const cnicVal = cnicMatch[0];
      const supportingChunk = findSupportingChunk(cnicVal) || chunks[0];
      factsToSave.push({
        userId: doc.userId,
        docId: doc._id,
        docVersion,
        fieldName: 'cnic_number',
        value: cnicVal,
        normalizedValue: cnicVal.replace(/-/g, ''),
        pageNo: supportingChunk ? supportingChunk.pageNo : 1,
        sourceQuote: cnicVal,
        sourceChunkId: supportingChunk ? supportingChunk._id : null,
        source,
      });
    }

    // Passport Number format (e.g. A982341 or 9 alphanumeric)
    const passportMatch = doc.text.match(/\b[A-Z]\d{7,8}\b/i);
    if (passportMatch) {
      const passVal = passportMatch[0].toUpperCase();
      const supportingChunk = findSupportingChunk(passVal) || chunks[0];
      factsToSave.push({
        userId: doc.userId,
        docId: doc._id,
        docVersion,
        fieldName: 'passport_number',
        value: passVal,
        normalizedValue: passVal,
        pageNo: supportingChunk ? supportingChunk.pageNo : 1,
        sourceQuote: passVal,
        sourceChunkId: supportingChunk ? supportingChunk._id : null,
        source,
      });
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

    const validFacts = facts.filter((f) => f.docId && !f.docId.deleted && !f.docId.hidden);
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

    // Path 7: Mandatory verification of the fact against source chunk text
    if (fact.sourceChunkId && fact.sourceChunkId.textOriginal) {
      const chunkText = fact.sourceChunkId.textOriginal;
      const quoteNormalized = ChunkingService.normalizeText(fact.sourceQuote).toLowerCase();
      const chunkNormalized = ChunkingService.normalizeText(chunkText).toLowerCase();

      if (!chunkNormalized.includes(quoteNormalized)) {
        console.warn(`[FactsService] Fact quote '${fact.sourceQuote}' failed verification against chunk.`);
        return null;
      }
    }

    return fact;
  }
}

module.exports = FactsService;
