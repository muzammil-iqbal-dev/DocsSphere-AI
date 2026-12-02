// Shared strict document-type detection & isolation helper
// Prevents cross-type leakage (e.g., returning a CNIC when user asks about a Passport).

const STRICT_DOC_TYPE_SYNONYMS = {
  passport: ['passport', 'pasport', 'پاسپورٹ'],
  cnic: ['cnic', 'national identity', 'identity card', 'id card', 'shanakhti', 'شناختی', 'nadra', 'b-form'],
  'driving licence': ['driving licence', 'driving license', 'driver licence', 'driver license', 'licence', 'license'],
  degree: ['degree', 'diploma', 'sanad', 'ڈگری'],
  transcript: ['transcript', 'marksheet', 'grade sheet', 'gpa', 'cgpa', 'ٹرانسکرپٹ'],
  cv: ['cv', 'resume', 'curriculum vitae'],
  'bank statement': ['bank statement', 'bank account', 'account statement'],
  invoice: ['invoice', 'tax invoice', 'receipt', 'utility bill', 'bill'],
  'research paper': ['research paper', 'ieee', 'paper', 'publication'],
  presentation: ['presentation', 'slides', 'slide deck', 'pptx'],
};

const GENERIC_TYPE_NOISE = new Set([
  'document',
  'documents',
  'file',
  'files',
  'identity',
  'identity document',
  'id',
  'record',
]);

/**
 * Extract canonical strict doc_types from LLM entities AND raw/resolved query text.
 * Deterministic scan guarantees "passport" / "cnic" are never missed even if LLM omits entities.
 */
function extractStrictDocTypes(understandingOrNull, rawText = '') {
  const found = new Set();
  const entities = (understandingOrNull && understandingOrNull.entities) || {};
  const llmTypes = Array.isArray(entities.doc_types) ? entities.doc_types : [];
  const combinedQuery = `${rawText || ''} ${(understandingOrNull && understandingOrNull.resolved_query) || ''}`.toLowerCase();

  for (const dt of llmTypes) {
    const clean = String(dt || '').toLowerCase().trim();
    if (!clean || GENERIC_TYPE_NOISE.has(clean)) continue;
    // Map alias to canonical key if possible
    let mapped = null;
    for (const [canon, syns] of Object.entries(STRICT_DOC_TYPE_SYNONYMS)) {
      if (canon === clean || syns.some((s) => clean.includes(s))) {
        mapped = canon;
        break;
      }
    }
    found.add(mapped || clean);
  }

  for (const [canon, syns] of Object.entries(STRICT_DOC_TYPE_SYNONYMS)) {
    if (syns.some((s) => new RegExp(`(?:^|[^a-z0-9])${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|[^a-z0-9])`, 'i').test(combinedQuery))) {
      found.add(canon);
    }
  }

  return Array.from(found);
}

/**
 * Check whether a document (or grouped retrieval record) strictly matches at least one requested docType,
 * enforcing mutual exclusion between Passport, CNIC, and Driving Licence.
 */
function docMatchesStrictTypes(docLike, strictTypes) {
  if (!strictTypes || strictTypes.length === 0) return true;

  const docType = String(docLike.type || docLike.docType || '').toLowerCase();
  const docName = String(docLike.name || docLike.docName || '').toLowerCase();
  const metaHay = `${docName} ${docType}`.trim();
  const textHay = `${metaHay} ${docLike.text || docLike.chunkText || ''}`.toLowerCase();

  return strictTypes.some((reqType) => {
    // Explicit cross-type exclusion for primary identity documents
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

    const syns = STRICT_DOC_TYPE_SYNONYMS[reqType] || [reqType];
    return syns.some((s) => textHay.includes(s));
  });
}

module.exports = {
  STRICT_DOC_TYPE_SYNONYMS,
  extractStrictDocTypes,
  docMatchesStrictTypes,
};
