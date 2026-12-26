// Dynamic document-type detection & isolation helper
// Works for ANY document type in the user's library (not hardcoded to a fixed list),
// while enforcing mutual exclusion between distinct primary identity documents.

// Dynamic phrases are only treated as strict document-type filters when they look like a
// document type. Topic phrases (e.g. "automata theory wali") must not hard-filter retrieval.
const DYNAMIC_TYPE_HINTS = /(insurance|policy|ticket|itinerary|boarding|pnr|invoice|receipt|bill|statement|salary|payslip|offer letter|experience letter|loan|licen[cs]e|permit|card|passport|cnic|degree|diploma|certificate|transcript|resume|cv|contract|agreement|lease|tenancy|prescription|lab report|medical report|bank account)/i;

const STRICT_DOC_TYPE_SYNONYMS = {
  passport: ['passport', 'pasport', 'پاسپورٹ'],
  cnic: ['cnic', 'national identity', 'identity card', 'id card', 'shanakhti', 'شناختی', 'nadra', 'b-form'],
  'driving licence': ['driving licence', 'driving license', 'driver licence', 'driver license', 'licence', 'license'],
  degree: ['degree', 'diploma', 'sanad', 'ڈگری'],
  transcript: ['transcript', 'marksheet', 'grade sheet', 'gpa', 'cgpa', 'ٹرانسکرپٹ'],
  cv: ['cv', 'resume', 'curriculum vitae'],
  'bank statement': ['bank statement', 'bank account', 'account statement'],
  invoice: ['invoice', 'tax invoice', 'receipt', 'utility bill', 'bill'],
  'research paper': ['research paper', 'ieee', 'publication'],
  presentation: ['presentation', 'slides', 'slide deck', 'pptx'],
};

const GENERIC_TYPE_NOISE = new Set([
  'document', 'documents', 'doc', 'docs', 'file', 'files',
  'identity', 'identity document', 'id', 'record', 'records',
  'image', 'images', 'photo', 'photos', 'picture', 'scan',
  'all', 'everything', 'anything', 'soon', 'latest', 'recent',
  'uploaded', 'active', 'expiring', 'expired', 'expiry', 'expire',
  'renewal', 'renew', 'detail', 'details', 'info', 'information',
  'number', 'date', 'status', 'summary', 'page', 'text',
]);

const QUERY_FILLER = new Set([
  'my', 'the', 'a', 'an', 'this', 'that', 'is', 'are', 'was', 'were',
  'when', 'what', 'where', 'which', 'who', 'how', 'does', 'do', 'did',
  'show', 'find', 'get', 'give', 'tell', 'check', 'open', 'search',
  'mera', 'meri', 'mere', 'kya', 'hai', 'hain', 'kab', 'kahan', 'dikhao', 'batao',
  'in', 'on', 'of', 'for', 'from', 'to', 'with', 'about', 'me',
]);

function normalizeToCanonical(phrase) {
  const clean = String(phrase || '').toLowerCase().trim();
  if (!clean || GENERIC_TYPE_NOISE.has(clean)) return '';
  for (const [canon, syns] of Object.entries(STRICT_DOC_TYPE_SYNONYMS)) {
    if (canon === clean || syns.some((s) => clean === s || clean.includes(s))) {
      return canon;
    }
  }
  return clean;
}

/**
 * Dynamically extract requested document phrase(s) from natural questions when LLM omits entities
 * or when called directly from Smart Search (e.g., "when does my health insurance expire?",
 * "what is my electricity bill amount?", "show my flight ticket").
 */
function extractDynamicPhrases(rawQuery) {
  const q = String(rawQuery || '').toLowerCase().replace(/[?.,!"]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!q) return [];
  const phrases = [];

  const patterns = [
    /(?:when\s+does|when\s+is|what\s+is|where\s+is|check|show|find|open|summarize|read)\s+(?:my|the|mera|meri|mere)?\s*([a-z0-9\s-]{3,40}?)\s+(?:expir(?:e|y|es|ed|ing)|valid(?:ity)?|due\s+date|number|amount|total|balance|date|detail|details|info|status|summary|renewal)\b/i,
    /(?:my|mera|meri|mere)\s+([a-z0-9\s-]{3,35}?)(?:\s+(?:kahan|kab|kya|dikhao|batao|ki|ka|ke)\b|$)/i,
  ];

  for (const re of patterns) {
    const m = q.match(re);
    if (m && m[1]) {
      const tokens = m[1]
        .trim()
        .split(/\s+/)
        .filter((w) => w.length >= 2 && !QUERY_FILLER.has(w) && !GENERIC_TYPE_NOISE.has(w));
      if (tokens.length > 0 && tokens.length <= 4) {
        phrases.push(tokens.join(' '));
      }
    }
  }

  // Also treat short direct noun queries (e.g. "health insurance", "electricity bill") as target type
  if (phrases.length === 0) {
    const directTokens = q
      .split(/\s+/)
      .filter((w) => w.length >= 2 && !QUERY_FILLER.has(w) && !GENERIC_TYPE_NOISE.has(w));
    if (directTokens.length >= 1 && directTokens.length <= 4) {
      phrases.push(directTokens.join(' '));
    }
  }

  return phrases;
}

/**
 * Extract canonical or dynamic strict doc_types from LLM entities AND raw/resolved query text.
 * Supports ANY document type in the world without closing the set to hardcoded types.
 */
function extractStrictDocTypes(understandingOrNull, rawText = '') {
  const found = new Set();
  const entities = (understandingOrNull && understandingOrNull.entities) || {};
  const llmTypes = Array.isArray(entities.doc_types) ? entities.doc_types : [];
  const combinedQuery = `${rawText || ''} ${(understandingOrNull && understandingOrNull.resolved_query) || ''}`.toLowerCase();

  for (const dt of llmTypes) {
    const canon = normalizeToCanonical(dt);
    if (canon) found.add(canon);
  }

  for (const [canon, syns] of Object.entries(STRICT_DOC_TYPE_SYNONYMS)) {
    if (syns.some((s) => new RegExp(`(?:^|[^a-z0-9])${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|[^a-z0-9])`, 'i').test(combinedQuery))) {
      found.add(canon);
    }
  }

  // Dynamic fallback for arbitrary document types (insurance, lease, ticket, salary slip, prescription, etc.)
  if (found.size === 0) {
    for (const phrase of extractDynamicPhrases(combinedQuery)) {
      if (!DYNAMIC_TYPE_HINTS.test(phrase)) continue;
      const canon = normalizeToCanonical(phrase);
      if (canon) found.add(canon);
    }
  }

  return Array.from(found);
}

/**
 * Check whether a document (or grouped retrieval record) matches at least one requested docType:
 * - Known synonyms checked via STRICT_DOC_TYPE_SYNONYMS with mutual exclusion on Passport/CNIC/Licence
 * - Any arbitrary document type checked dynamically by requiring all significant phrase tokens to appear
 */
function docMatchesStrictTypes(docLike, strictTypes) {
  if (!strictTypes || strictTypes.length === 0) return true;

  const docType = String(docLike.type || docLike.docType || '').toLowerCase();
  const docName = String(docLike.name || docLike.docName || '').toLowerCase();
  const textHay = `${docName} ${docType} ${docLike.text || docLike.chunkText || ''}`.toLowerCase();

  return strictTypes.some((reqType) => {
    if (reqType === 'passport') {
      if ((docType.includes('cnic') || docType.includes('national identity') || docType.includes('driving')) && !docType.includes('passport')) {
        return false;
      }
      return STRICT_DOC_TYPE_SYNONYMS.passport.some((s) => textHay.includes(s));
    }

    if (reqType === 'cnic') {
      if ((docType.includes('passport') || docType.includes('driving')) && !docType.includes('cnic') && !docType.includes('national identity')) {
        return false;
      }
      return STRICT_DOC_TYPE_SYNONYMS.cnic.some((s) => textHay.includes(s));
    }

    if (reqType === 'driving licence') {
      if ((docType.includes('passport') || docType.includes('cnic') || docType.includes('national identity')) && !docType.includes('licence') && !docType.includes('license')) {
        return false;
      }
      return STRICT_DOC_TYPE_SYNONYMS['driving licence'].some((s) => textHay.includes(s));
    }

    if (STRICT_DOC_TYPE_SYNONYMS[reqType]) {
      return STRICT_DOC_TYPE_SYNONYMS[reqType].some((s) => textHay.includes(s));
    }

    // Dynamic arbitrary document matching: e.g. "health insurance" requires both "health" & "insurance"
    if (textHay.includes(reqType)) return true;
    const reqTokens = reqType
      .split(/\s+/)
      .filter((t) => t.length >= 3 && !GENERIC_TYPE_NOISE.has(t) && !QUERY_FILLER.has(t));
    if (reqTokens.length === 0) return true;
    return reqTokens.every((t) => textHay.includes(t));
  });
}

module.exports = {
  STRICT_DOC_TYPE_SYNONYMS,
  extractStrictDocTypes,
  docMatchesStrictTypes,
};
