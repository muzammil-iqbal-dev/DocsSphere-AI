// Tier-0 Deterministic Normalizer & Exact/Title/Filename/Alias/Entity Lock
// Zero hardcoded domain/subject rules: all vocabulary is derived dynamically from the user's library catalog.
const ChunkingService = require('../chunkingService');

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'is', 'are', 'was', 'were', 'in', 'on', 'at', 'to', 'for', 'of', 'and', 'or', 'by', 'with',
  'my', 'me', 'show', 'find', 'get', 'where', 'what', 'when', 'how', 'much', 'many', 'which', 'file', 'files',
  'doc', 'docs', 'document', 'documents', 'notes', 'note', 'page', 'summary', 'summarize', 'explain', 'tell',
  'meri', 'mera', 'mere', 'kahan', 'kaha', 'kidr', 'kidhar', 'kab', 'kb', 'kya', 'kia', 'dikhao', 'dikha',
  'batao', 'btao', 'uski', 'uska', 'uske', 'iska', 'iski', 'iske', 'usme', 'usmein', 'isme', 'ismein',
  'wala', 'wali', 'wale', 'ka', 'ki', 'ke', 'ko', 'se', 'pe', 'par', 'me', 'mein', 'hai', 'hain', 'ho', 'h', 'hy',
  'aur', 'konsi', 'konsa', 'kitna', 'kitni', 'likha', 'howa', 'hua', 'hui', 'please', 'about', 'related',
]);

const ROMAN_URDU_INTENT_MAP = [
  [/\b(kahan|kaha|kidr|kidhar)\b/gi, 'where'],
  [/\b(dikhao|dikha|batao|btao)\b/gi, 'show'],
  [/\b(khulasa|mukhtasar)\b/gi, 'summary'],
  [/\b(farq|muqabla)\b/gi, 'difference'],
  [/\b(kitna|kitni)\b/gi, 'how much'],
  [/\b(kab|kb)\b/gi, 'when'],
  [/\b(samjhao|samjha)\b/gi, 'explain'],
];

function phoneticSkeleton(token) {
  const s = String(token || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!s) return '';
  if (s.length <= 2) return s;
  // Keep first char, collapse consecutive duplicates, drop internal vowels (a,e,i,o,u,y)
  const first = s[0];
  const rest = s.slice(1).replace(/[aeiouy]/g, '');
  const collapsed = (first + rest).replace(/(.)\1+/g, '$1');
  return collapsed;
}

function editDistance(a, b, maxDist = 2) {
  if (a === b) return 0;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > maxDist) return maxDist + 1;
  const prev = Array.from({ length: lb + 1 }, (_, j) => j);
  const curr = new Array(lb + 1);
  for (let i = 1; i <= la; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    for (let j = 1; j <= lb; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (curr[j] < rowMin) rowMin = curr[j];
    }
    if (rowMin > maxDist) return maxDist + 1;
    for (let j = 0; j <= lb; j++) prev[j] = curr[j];
  }
  return prev[lb];
}

function tokenizeNormalized(text) {
  return (ChunkingService.normalizeText(text || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || []);
}

function buildDynamicVocab(catalog = []) {
  const vocab = new Set();
  for (const doc of catalog) {
    const parts = [
      doc.name,
      doc.originalName ? String(doc.originalName).replace(/\.[a-z0-9]{2,5}$/i, '') : '',
      doc.subjectArea,
      ...(Array.isArray(doc.topics) ? doc.topics : []),
      ...(Array.isArray(doc.concepts) ? doc.concepts : []),
      ...(Array.isArray(doc.entities) ? doc.entities : []),
    ];
    for (const part of parts) {
      for (const tok of tokenizeNormalized(part)) {
        if (tok.length >= 3 && !STOP_WORDS.has(tok)) vocab.add(tok);
      }
    }
  }
  return Array.from(vocab);
}

function normalizeQueryDeterministic(rawText, catalog = []) {
  let text = String(rawText || '').trim();
  for (const [rx, rep] of ROMAN_URDU_INTENT_MAP) {
    text = text.replace(rx, rep);
  }
  const vocab = buildDynamicVocab(catalog);
  const vocabSet = new Set(vocab);
  const vocabBySkeleton = new Map();
  for (const v of vocab) {
    const sk = phoneticSkeleton(v);
    if (!vocabBySkeleton.has(sk)) vocabBySkeleton.set(sk, []);
    vocabBySkeleton.get(sk).push(v);
  }

  const rawTokens = tokenizeNormalized(rawText);
  const correctedTokens = [];
  const matchedCatalogTerms = [];

  for (const tok of rawTokens) {
    if (STOP_WORDS.has(tok) || tok.length < 3) {
      correctedTokens.push(tok);
      continue;
    }
    if (vocabSet.has(tok)) {
      correctedTokens.push(tok);
      matchedCatalogTerms.push(tok);
      continue;
    }
    // Check glued words (e.g., "ketonebodies" -> "ketone", "bodies")
    let splitMatched = false;
    if (tok.length >= 7) {
      for (let cut = 3; cut <= tok.length - 3; cut++) {
        const left = tok.slice(0, cut);
        const right = tok.slice(cut);
        if (vocabSet.has(left) && vocabSet.has(right)) {
          correctedTokens.push(left, right);
          matchedCatalogTerms.push(left, right);
          splitMatched = true;
          break;
        }
      }
    }
    if (splitMatched) continue;

    // Phonetic or strict 1-edit fuzzy match against library vocab (never corrupt distinct words like urinary->primary)
    const sk = phoneticSkeleton(tok);
    const skCandidates = vocabBySkeleton.get(sk) || [];
    let bestMatch = null;
    let bestDist = 99;
    const maxDist = tok.length >= 6 ? 2 : 1;

    for (const cand of skCandidates) {
      const d = editDistance(tok, cand, maxDist + 1);
      if (d < bestDist) {
        bestDist = d;
        bestMatch = cand;
      }
    }
    if (!bestMatch || bestDist > maxDist) {
      for (const cand of vocab) {
        if (Math.abs(cand.length - tok.length) > 1) continue;
        const d = editDistance(tok, cand, 1);
        if (d <= 1 && d < bestDist) {
          bestDist = d;
          bestMatch = cand;
        }
      }
    }
    if (bestMatch) {
      correctedTokens.push(bestMatch);
      matchedCatalogTerms.push(bestMatch);
    } else {
      correctedTokens.push(tok);
    }
  }

  const pageMatch = String(rawText || '').match(/\b(?:page|pg|p\.?|safha|صفحہ)\s*#?\s*(\d{1,3})\b/i);
  const pageRef = pageMatch ? parseInt(pageMatch[1], 10) : null;

  const qLower = String(rawText || '').toLowerCase();
  const isLookupIntent =
    /\b(kahan|kaha|kidr|kidhar|dikhao|dikha|where|find|show|locate|file|wali file|wala doc)\b/i.test(qLower) &&
    !/\b(kitna|kitni|how much|how many|when|kab|kb|what is|kya likha|explain|samjhao|compare|farq|summar|khulasa)\b/i.test(qLower) &&
    !pageRef;
  const isSummarizeIntent = /\b(summar|summary|khulasa|mukhtasar|overview)\b|خلاصہ|خلاصه/i.test(qLower);

  return {
    rawText: String(rawText || '').trim(),
    normalizedText: correctedTokens.join(' '),
    correctedTokens,
    matchedCatalogTerms: Array.from(new Set(matchedCatalogTerms)),
    pageRef,
    isLookupIntent,
    isSummarizeIntent,
  };
}

function scoreDocTitleMatch(normInfo, doc) {
  const titleRaw = String(doc.name || doc.originalName || '').replace(/\.[a-z0-9]{2,5}$/i, '');
  const titleTokens = tokenizeNormalized(titleRaw).filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
  if (!titleTokens.length) return 0;

  const queryTerms = normInfo.correctedTokens.filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
  if (!queryTerms.length) return 0;

  const titleSet = new Set(titleTokens);
  const titleSkSet = new Set(titleTokens.map(phoneticSkeleton));

  let titleHits = 0;
  for (const tt of titleTokens) {
    if (queryTerms.includes(tt) || queryTerms.some((qt) => qt.length >= 4 && (tt.startsWith(qt) || qt.startsWith(tt)))) {
      titleHits++;
    } else if (queryTerms.some((qt) => phoneticSkeleton(qt) === phoneticSkeleton(tt))) {
      titleHits += 0.9;
    }
  }
  const titleCoverage = titleHits / titleTokens.length;

  let queryHits = 0;
  for (const qt of queryTerms) {
    if (titleSet.has(qt) || titleSkSet.has(phoneticSkeleton(qt))) {
      queryHits++;
    }
  }
  const queryCoverage = queryHits / queryTerms.length;

  const titleJoined = titleTokens.join(' ');
  const queryJoined = queryTerms.join(' ');
  const exactSubstring = titleJoined.length >= 4 && (queryJoined.includes(titleJoined) || titleJoined.includes(queryJoined));

  if (exactSubstring && titleCoverage >= 0.75) return 0.98;
  return Number((titleCoverage * 0.65 + queryCoverage * 0.35).toFixed(3));
}

function resolveTier0Lock(rawText, history = [], catalog = []) {
  if (!catalog || !catalog.length) return { norm: normalizeQueryDeterministic(rawText, []), lockedDoc: null };
  const norm = normalizeQueryDeterministic(rawText, catalog);
  const qLower = String(rawText || '').toLowerCase();

  // Check pronoun / follow-up lock first (e.g., "usme page 2 pe kya likha hai", "uski expiry?")
  const hasFollowupPronoun = /\b(usme|usmein|isme|ismein|uski|uska|uske|iska|iski|iske|that doc|this doc|wo wali|woh wali|it|its|same)\b/i.test(qLower);
  if (hasFollowupPronoun && Array.isArray(history) && history.length > 0) {
    const lastAssistant = [...history].reverse().find((t) => t.role === 'assistant' && ((t.docIds && t.docIds.length) || (t.docNames && t.docNames.length)));
    if (lastAssistant) {
      const targetId = lastAssistant.docIds && lastAssistant.docIds[0] ? String(lastAssistant.docIds[0]) : '';
      const targetName = lastAssistant.docNames && lastAssistant.docNames[0] ? String(lastAssistant.docNames[0]).toLowerCase() : '';
      const found = catalog.find((d) => (targetId && String(d._id) === targetId) || (targetName && String(d.name || '').toLowerCase() === targetName));
      if (found) {
        return {
          norm,
          lockedDoc: found,
          lockScore: 0.95,
          matchType: 'followup_history',
          pageRef: norm.pageRef,
          isLookupIntent: norm.isLookupIntent,
          isSummarizeIntent: norm.isSummarizeIntent,
        };
      }
    }
  }

  const scored = catalog
    .map((doc) => ({ doc, score: scoreDocTitleMatch(norm, doc) }))
    .filter((x) => x.score >= 0.55)
    .sort((a, b) => {
      if (Math.abs(b.score - a.score) > 0.04) return b.score - a.score;
      // Prefer Ready / indexed doc when scores tie (e.g., duplicate uploads)
      const aReady = a.doc.status === 'Ready' && a.doc.chunkCount > 0 ? 1 : 0;
      const bReady = b.doc.status === 'Ready' && b.doc.chunkCount > 0 ? 1 : 0;
      if (bReady !== aReady) return bReady - aReady;
      return (b.doc.chunkCount || 0) - (a.doc.chunkCount || 0);
    });

  if (scored.length === 0) {
    return { norm, lockedDoc: null };
  }

  const top = scored[0];
  const second = scored[1];
  const clearWinner = top.score >= 0.72 || (!second || top.score - second.score >= 0.12);
  if (!clearWinner && top.score < 0.65) {
    return { norm, lockedDoc: null };
  }

  return {
    norm,
    lockedDoc: top.doc,
    lockScore: top.score,
    matchType: top.score >= 0.95 ? 'exact_title' : 'fuzzy_title',
    pageRef: norm.pageRef,
    isLookupIntent: norm.isLookupIntent,
    isSummarizeIntent: norm.isSummarizeIntent,
  };
}

module.exports = {
  phoneticSkeleton,
  editDistance,
  normalizeQueryDeterministic,
  resolveTier0Lock,
  buildDynamicVocab,
};
