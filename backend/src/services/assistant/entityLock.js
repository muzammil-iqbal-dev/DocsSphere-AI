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
  'aur', 'konsi', 'konsa', 'kitna', 'kitni', 'likha', 'likhi', 'howa', 'hua', 'hui', 'please', 'about', 'related',
  'jisme', 'jismein', 'jiska', 'jiski', 'tha', 'thi', 'the', 'main',
]);

// Generic structural / document-type tokens that cannot uniquely identify a document on their own
const GENERIC_DOC_TYPE_TOKENS = new Set([
  'assignment', 'assignments', 'lab', 'labs', 'report', 'reports', 'invoice', 'invoices',
  'notes', 'note', 'document', 'documents', 'doc', 'docs', 'file', 'files', 'paper', 'papers',
  'slides', 'slide', 'deck', 'presentation', 'sheet', 'chapter', 'part', 'section', 'module',
  'project', 'proposal', 'assessment', 'case', 'study', 'no', 'num', 'number', 'version', 'ver',
  'copy', 'final', 'draft', 'new', 'old', 'pdf', 'docx', 'pptx', 'xlsx', 'txt',
  'question', 'solved', 'solution', 'numerical', 'handwritten', 'typed',
]);

function detectQueryRoleIntent(rawText) {
  const q = String(rawText || '').toLowerCase();
  const wantsQuestionPaper = /\b(question\s*paper|due\s*date|total\s*marks|submission\s*date|instructions)\b/i.test(q);
  const wantsSolved = /\b(solved\s*copy|solved|solution|numerical|calculation|handwritten|kya\s*bana|answer|median|mean|midpoint)\b/i.test(q);
  const wantsLab = /\b(lab\s*manual|lab\s*\d+|experiment|colab)\b/i.test(q);
  if (wantsQuestionPaper && !wantsSolved) return 'question_paper';
  if (wantsSolved && !wantsQuestionPaper) return 'solved_submission';
  if (wantsLab && !wantsSolved && !wantsQuestionPaper) return 'lab_manual';
  return null;
}

function isGenericStructuralToken(tok) {
  const t = String(tok || '').toLowerCase();
  if (!t) return true;
  if (GENERIC_DOC_TYPE_TOKENS.has(t)) return true;
  if (/^\d{1,2}$/.test(t)) return true;
  return false;
}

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
    /\b(kahan|kaha|kidr|kidhar|dikhao|dikha|where|find|show|locate|file|wali file|wala doc|chahiye)\b/i.test(qLower) &&
    !/\b(kitna|kitni|how much|how many|when|kab|kb|what is|kya likha|kya bana|kya aya|explain|samjhao|compare|farq|summar|khulasa|numerical|mean|median|midpoint|calculation)\b/i.test(qLower) &&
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
  const titleTokens = tokenizeNormalized(titleRaw).filter((t) => (t.length >= 2 || /^\d+$/.test(t)) && !STOP_WORDS.has(t));
  if (!titleTokens.length) return { score: 0, matchedTokens: [], onlyGenericMatched: true };

  const queryTerms = normInfo.correctedTokens.filter((t) => (t.length >= 2 || /^\d+$/.test(t)) && !STOP_WORDS.has(t));
  if (!queryTerms.length) return { score: 0, matchedTokens: [], onlyGenericMatched: true };

  const titleSet = new Set(titleTokens);
  const titleSkSet = new Set(titleTokens.map(phoneticSkeleton));

  let titleHits = 0;
  const matchedTokens = [];
  for (const tt of titleTokens) {
    if (queryTerms.includes(tt) || queryTerms.some((qt) => qt.length >= 4 && (tt.startsWith(qt) || qt.startsWith(tt)))) {
      titleHits++;
      matchedTokens.push(tt);
    } else if (queryTerms.some((qt) => phoneticSkeleton(qt) === phoneticSkeleton(tt))) {
      titleHits += 0.9;
      matchedTokens.push(tt);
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
  const onlyGenericMatched = matchedTokens.length === 0 || matchedTokens.every(isGenericStructuralToken);

  const score = (exactSubstring && titleCoverage >= 0.75)
    ? 0.98
    : Number((titleCoverage * 0.65 + queryCoverage * 0.35).toFixed(3));
  return { score, matchedTokens, onlyGenericMatched };
}

function extractQueryQualifiers(normInfo, excludeTokens = []) {
  const excludeSet = new Set(excludeTokens.map((t) => t.toLowerCase()));
  return Array.from(new Set(
    normInfo.correctedTokens.filter((t) =>
      t.length >= 3 &&
      !STOP_WORDS.has(t) &&
      !isGenericStructuralToken(t) &&
      !excludeSet.has(t.toLowerCase())
    )
  ));
}

function scoreQualifierSupport(qualifiers, doc, queryRole = null) {
  if (!qualifiers.length && !queryRole) return 1;
  const hayText = [
    doc.name,
    doc.originalName ? String(doc.originalName).replace(/\.[a-z0-9]{2,5}$/i, '') : '',
    doc.summary,
    doc.headText,
    doc.subjectArea,
    doc.type,
    doc.category,
    ...(Array.isArray(doc.topics) ? doc.topics : []),
    ...(Array.isArray(doc.concepts) ? doc.concepts : []),
    ...(Array.isArray(doc.entities) ? doc.entities : []),
  ].filter(Boolean).join(' ');

  const hayTokens = tokenizeNormalized(hayText);
  const haySet = new Set(hayTokens);
  const haySkSet = new Set(hayTokens.map(phoneticSkeleton));

  let hits = 0;
  for (const qt of qualifiers) {
    if (haySet.has(qt) || hayTokens.some((ht) => ht.length >= 4 && (ht.includes(qt) || qt.includes(ht)))) {
      hits += 1;
    } else if (haySkSet.has(phoneticSkeleton(qt))) {
      hits += 0.85;
    }
  }
  let base = qualifiers.length ? hits / qualifiers.length : 1;
  if (queryRole && doc.docRole && doc.docRole !== 'general') {
    if (doc.docRole === queryRole) base += 0.35;
    else if (
      (queryRole === 'question_paper' && doc.docRole === 'solved_submission') ||
      (queryRole === 'solved_submission' && doc.docRole === 'question_paper')
    ) {
      base -= 0.35;
    }
  }
  return Number(Math.max(0, Math.min(1.35, base)).toFixed(3));
}

function resolveTier0Lock(rawText, history = [], catalog = []) {
  if (!catalog || !catalog.length) return { norm: normalizeQueryDeterministic(rawText, []), lockedDoc: null };
  const norm = normalizeQueryDeterministic(rawText, catalog);
  const qLower = String(rawText || '').toLowerCase();

  const queryRole = detectQueryRoleIntent(rawText);

  // Check pronoun / follow-up lock first (e.g., "usme page 2 pe kya likha hai", "jo tune pehle ... diya tha")
  const hasFollowupPronoun = /\b(jo\s+tune\s+pehle|pehle\s+wala|pehle\s+wali|usme|usmein|isme|ismein|uski|uska|uske|iska|iski|iske|that doc|this doc|wo wali|woh wali|it|its|same|previous)\b/i.test(qLower);
  if (hasFollowupPronoun && Array.isArray(history) && history.length > 0) {
    const lastAssistant = [...history].reverse().find((t) => t.role === 'assistant' && ((t.docIds && t.docIds.length) || (t.docNames && t.docNames.length)));
    if (lastAssistant) {
      const candidateIds = (lastAssistant.docIds || []).map(String);
      const matchedHistoryDocs = catalog.filter((d) => candidateIds.includes(String(d._id)));
      let found = matchedHistoryDocs[0] || null;
      if (matchedHistoryDocs.length > 1 && queryRole) {
        found = matchedHistoryDocs.find((d) => d.docRole === queryRole) || found;
      }
      if (!found && lastAssistant.docNames && lastAssistant.docNames[0]) {
        const targetName = String(lastAssistant.docNames[0]).toLowerCase();
        found = catalog.find((d) => String(d.name || '').toLowerCase() === targetName) || null;
      }
      if (found) {
        return {
          norm,
          lockedDoc: found,
          lockScore: 0.95,
          matchType: 'followup_history',
          queryRole,
          pageRef: norm.pageRef,
          isLookupIntent: false,
          isSummarizeIntent: norm.isSummarizeIntent,
        };
      }
    }
  }

  const titleScored = catalog
    .map((doc) => {
      const tm = scoreDocTitleMatch(norm, doc);
      return { doc, score: tm.score, matchedTokens: tm.matchedTokens, onlyGenericMatched: tm.onlyGenericMatched };
    })
    .filter((x) => x.score >= 0.45);

  // Extract discriminating qualifiers beyond any generic title tokens
  const topTitleTokens = titleScored.length ? titleScored.slice().sort((a, b) => b.score - a.score)[0].matchedTokens : [];
  const qualifiers = extractQueryQualifiers(norm, topTitleTokens);

  if (titleScored.length === 0 && qualifiers.length === 0 && !queryRole) {
    return { norm, lockedDoc: null };
  }

  // Case 1: Query has discriminating qualifiers or explicit role intent beyond the title
  if (qualifiers.length > 0 || queryRole) {
    // Score ALL catalog docs by qualifier support + role + title affinity
    const disambiguated = catalog
      .map((doc) => {
        const tm = scoreDocTitleMatch(norm, doc);
        const qScore = scoreQualifierSupport(qualifiers, doc, queryRole);
        const combined = qScore * 0.75 + tm.score * 0.25;
        return { doc, titleScore: tm.score, onlyGenericMatched: tm.onlyGenericMatched, qualifierScore: qScore, combined };
      })
      .sort((a, b) => {
        if (Math.abs(b.qualifierScore - a.qualifierScore) > 0.08) return b.qualifierScore - a.qualifierScore;
        if (Math.abs(b.combined - a.combined) > 0.04) return b.combined - a.combined;
        const aReady = a.doc.status === 'Ready' && a.doc.chunkCount > 0 ? 1 : 0;
        const bReady = b.doc.status === 'Ready' && b.doc.chunkCount > 0 ? 1 : 0;
        return bReady - aReady;
      });

    const winner = disambiguated[0];
    const runnerUp = disambiguated[1];
    const sameRoleDuplicate =
      winner && runnerUp &&
      winner.doc.docRole && runnerUp.doc.docRole === winner.doc.docRole &&
      Math.abs(winner.qualifierScore - runnerUp.qualifierScore) <= 0.08 &&
      String(winner.doc.summary || '').slice(0, 60) === String(runnerUp.doc.summary || '').slice(0, 60);

    // Lock ONLY if the winner strongly supports the qualifiers + role and clearly beats any non-duplicate runner-up;
    // otherwise reject Tier-0 lock so Tier-1 hybrid/chunk retrieval resolves it from full text.
    if (
      winner &&
      winner.qualifierScore >= 0.70 &&
      (!runnerUp || sameRoleDuplicate || winner.qualifierScore - runnerUp.qualifierScore >= 0.20)
    ) {
      return {
        norm,
        lockedDoc: winner.doc,
        lockScore: Number(winner.combined.toFixed(3)),
        qualifierScore: winner.qualifierScore,
        queryRole,
        matchType: 'qualifier_disambiguated',
        pageRef: norm.pageRef,
        isLookupIntent: norm.isLookupIntent,
        isSummarizeIntent: norm.isSummarizeIntent,
      };
    }

    // Reject Tier-0 lock when qualifiers are present but not uniquely resolved by metadata/summary
    return { norm, lockedDoc: null, qualifierRejected: true, qualifiers, queryRole };
  }

  // Case 2: No discriminating qualifiers beyond title tokens
  const strongTitleMatches = titleScored
    .filter((x) => x.score >= 0.55)
    .sort((a, b) => {
      if (Math.abs(b.score - a.score) > 0.04) return b.score - a.score;
      const aReady = a.doc.status === 'Ready' && a.doc.chunkCount > 0 ? 1 : 0;
      const bReady = b.doc.status === 'Ready' && b.doc.chunkCount > 0 ? 1 : 0;
      if (bReady !== aReady) return bReady - aReady;
      return (b.doc.chunkCount || 0) - (a.doc.chunkCount || 0);
    });

  if (strongTitleMatches.length === 0) {
    return { norm, lockedDoc: null };
  }

  // If >=2 distinct documents share generic title tokens and query has no qualifiers, return disambiguated list
  const top = strongTitleMatches[0];
  const closePeers = strongTitleMatches.filter((x) => top.score - x.score <= 0.1);
  if (top.onlyGenericMatched && closePeers.length >= 2) {
    return {
      norm,
      lockedDoc: null,
      disambiguateCandidates: closePeers.slice(0, 5).map((x) => x.doc),
      pageRef: norm.pageRef,
      isLookupIntent: norm.isLookupIntent,
      isSummarizeIntent: norm.isSummarizeIntent,
    };
  }

  const second = strongTitleMatches[1];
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
  extractQueryQualifiers,
  scoreQualifierSupport,
  isGenericStructuralToken,
  detectQueryRoleIntent,
};
