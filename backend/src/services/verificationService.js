// Deterministic Verification Service (Step E of RAG Pipeline)
// Enforces that NO unverified claim or hallucinated date/number ever reaches the user.
const Chunk = require('../models/Chunk');
const ChunkingService = require('./chunkingService');

class VerificationService {
  /**
   * Normalizes dates into canonical ISO YYYY-MM-DD
   * Handles: 18-04-2029, 2029/04/18, April 18, 2029, 18th April 2029
   * @param {string} str
   * @returns {string[]} Array of detected canonical dates
   */
  static extractAndNormalizeDates(str) {
    if (!str) return [];
    const dates = [];

    // Numeric dates (DD-MM-YYYY, DD.MM.YYYY, or YYYY-MM-DD)
    const ymdDates = str.match(/\b\d{4}[-/.]\d{1,2}[-/.]\d{1,2}\b/g) || [];
    for (const d of ymdDates) {
      const [y, m, day] = d.split(/[-/.]/).map((n) => parseInt(n, 10));
      if (m >= 1 && m <= 12 && day >= 1 && day <= 31) {
        dates.push(new Date(Date.UTC(y, m - 1, day)).toISOString().split('T')[0]);
      }
    }

    const dmyDates = str.match(/\b\d{1,2}[-/.]\d{1,2}[-/.]\d{4}\b/g) || [];
    for (const d of dmyDates) {
      let [a, b, y] = d.split(/[-/.]/).map((n) => parseInt(n, 10));
      let day = a;
      let month = b;
      if (b > 12 && a <= 12) {
        month = a;
        day = b;
      }
      if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
        dates.push(new Date(Date.UTC(y, month - 1, day)).toISOString().split('T')[0]);
      }
    }

    // Textual dates (e.g. April 18, 2029)
    const textDates = str.match(/\b(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}\b/gi) || [];
    for (const d of textDates) {
      const parsed = Date.parse(d);
      if (!isNaN(parsed)) {
        dates.push(new Date(parsed).toISOString().split('T')[0]);
      }
    }

    return Array.from(new Set(dates));
  }

  /**
   * Extracts numbers and alphanumeric ID tokens (e.g. CNIC, passport, GPA)
   * @param {string} str
   * @returns {string[]} Normalized tokens
   */
  static extractKeyEntityTokens(str) {
    if (!str) return [];
    const norm = ChunkingService.normalizeText(str);
    // Find numbers, IDs with hyphens, and currency amounts
    const matches = norm.match(/\b\d+(?:[.-]\d+)*\b|[A-Z]\d{6,8}/g) || [];
    return Array.from(new Set(matches.map((m) => m.replace(/[-.]/g, ''))));
  }

  /**
   * Deterministically verifies all claims in an LLM generated answer
   * @param {object} generatedResponse { answerable, answer_text, claims, confidence }
   * @param {string} userId Authenticated Document Owner ID
   * @param {Array<object>} retrievedChunks Chunks supplied in prompt context
   * @returns {Promise<{verified: boolean, verifiedResponse: object, violations: string[]}>}
   */
  static async verifyGroundedAnswer(generatedResponse, userId, retrievedChunks) {
    if (!generatedResponse || !generatedResponse.claims || generatedResponse.claims.length === 0) {
      return {
        verified: true,
        verifiedResponse: generatedResponse,
        violations: [],
      };
    }

    const chunkMap = new Map();
    for (const ch of retrievedChunks) {
      chunkMap.set(ch._id.toString(), ch);
    }

    const verifiedClaims = [];
    const violations = [];

    for (let i = 0; i < generatedResponse.claims.length; i++) {
      const claim = generatedResponse.claims[i];
      const chunkId = claim.chunk_id ? claim.chunk_id.toString() : null;
      const quote = claim.quote || '';
      const statement = claim.statement || '';

      if (!chunkId || !chunkMap.has(chunkId)) {
        violations.push(`Claim ${i + 1}: chunk_id '${chunkId}' was not found in authenticated context.`);
        continue;
      }

      const chunk = chunkMap.get(chunkId);

      // Rule 3: User isolation and document lifecycle check
      if ((chunk.userId && chunk.userId.toString() !== userId.toString()) || chunk.hidden || chunk.deleted) {
        violations.push(`Claim ${i + 1}: chunk belongs to another user or is hidden/deleted.`);
        continue;
      }

      // Rule 1: Substring quote check (tolerance for whitespace/casing normalization only)
      const normQuote = ChunkingService.normalizeText(quote).toLowerCase();
      const normChunkText = ChunkingService.normalizeText(chunk.textOriginal).toLowerCase();

      if (!normChunkText.includes(normQuote)) {
        violations.push(`Claim ${i + 1}: Quote '${quote.slice(0, 40)}...' is not a verbatim substring of chunk original text.`);
        continue;
      }

      // Rule 2: Entity Grounding (Every date and number in statement must exist in verified quote)
      const statementDates = this.extractAndNormalizeDates(statement);
      const quoteDates = this.extractAndNormalizeDates(quote);
      const ungroundedDate = statementDates.find((sd) => !quoteDates.includes(sd));
      if (ungroundedDate) {
        violations.push(`Claim ${i + 1}: Statement contains date '${ungroundedDate}' not supported by cited quote.`);
        continue;
      }

      const statementTokens = this.extractKeyEntityTokens(statement);
      const quoteTokens = this.extractKeyEntityTokens(quote);
      const ungroundedToken = statementTokens.find((st) => !quoteTokens.includes(st) && st.length > 2);
      if (ungroundedToken) {
        violations.push(`Claim ${i + 1}: Statement contains entity '${ungroundedToken}' not supported by cited quote.`);
        continue;
      }

      verifiedClaims.push(claim);
    }

    const allVerified = violations.length === 0 && verifiedClaims.length > 0;

    return {
      verified: allVerified,
      verifiedResponse: {
        ...generatedResponse,
        answerable: allVerified,
        claims: verifiedClaims,
      },
      violations,
    };
  }
}

module.exports = VerificationService;

