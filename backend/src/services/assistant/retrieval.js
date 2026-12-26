// Stage 3: Multi-Variant Parallel Hybrid Retrieval + Entity Boost + Doc Collapse + Rerank
const ragConfig = require('../../config/ragConfig');
const Document = require('../../models/Document');
const Chunk = require('../../models/Chunk');
const HybridSearchService = require('../hybridSearchService');
const traceService = require('../traceService');
const { rerank } = require('./rerank');

const _lockedChunksCache = new Map();
const LOCKED_CACHE_TTL_MS = 60 * 1000;

const TITLE_QUERY_STOP_WORDS = new Set(['find', 'show', 'get', 'my', 'the', 'a', 'an', 'to', 'for', 'in', 'of', 'and', 'please', 'document', 'documents', 'file', 'files']);

function titleMatchCoverage(query, title) {
  const terms = (String(query || '').normalize('NFKC').toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) || [])
    .filter((term) => term.length > 1 && !TITLE_QUERY_STOP_WORDS.has(term));
  if (terms.length < 2) return 0;
  const titleTerms = new Set(String(title || '').normalize('NFKC').toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) || []);
  const covered = terms.filter((term) => titleTerms.has(term) || [...titleTerms].some((titleTerm) => titleTerm.startsWith(term) || term.startsWith(titleTerm)));
  return covered.length / terms.length;
}

async function retrieveCandidates(understanding, rawText, userId, options = {}) {
  const {
    relaxed = false,
    skipRerank = false,
    limitPerVariant = 15,
  } = options;

  const entities = understanding.entities || {};
  const resolvedQuery = understanding.resolved_query || rawText;

  let rawVariants;
  if (relaxed) {
    // Relaxed fallback variants: core doc_types / nouns only
    const docTypeTerms = Array.isArray(entities.doc_types) ? entities.doc_types : [];
    const tokens = resolvedQuery.toLocaleLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [];
    const core = tokens.slice(0, 4).join(' ');
    rawVariants = [docTypeTerms.join(' '), core, (understanding.topic_expansion || []).slice(0, 8).join(' '), rawText || resolvedQuery];
  } else {
    rawVariants = Array.isArray(understanding.search_variants) ? understanding.search_variants.slice(0, 4) : [];
    if (!rawVariants.length) rawVariants = [resolvedQuery, rawText];
  }

  const lockedIdHint = understanding.lockedDocId ? String(understanding.lockedDocId) : '';
  if (lockedIdHint) {
    const { extractQueryQualifiers, normalizeQueryDeterministic, phoneticSkeleton, editDistance, detectQueryRoleIntent } = require('./entityLock');
    const ClassifierService = require('../classifierService');
    const normInfo = normalizeQueryDeterministic(`${rawText || ''} ${resolvedQuery || ''}`, []);
    const qContentTerms = extractQueryQualifiers(normInfo, []);
    const wantsNumerical = /\b(numerical|mean|median|midpoint|sum|matrix|calculate|calculation|value|marks|due date|translation|rotation|tx|ty)\b/i.test(`${rawText || ''} ${resolvedQuery || ''}`);
    const wantsMatrix = /\bmatrix\b/i.test(`${rawText || ''} ${resolvedQuery || ''}`);
    const queryRole = detectQueryRoleIntent(`${rawText || ''} ${resolvedQuery || ''}`);

    const cacheKey = `${userId}:${lockedIdHint}`;
    const cachedEntry = _lockedChunksCache.get(cacheKey);
    let lockedDoc = cachedEntry && Date.now() - cachedEntry.ts < LOCKED_CACHE_TTL_MS ? cachedEntry.doc : null;
    let lockedChunksRaw = cachedEntry && Date.now() - cachedEntry.ts < LOCKED_CACHE_TTL_MS ? cachedEntry.chunks : null;

    if (!lockedDoc || !lockedChunksRaw) {
      [lockedDoc, lockedChunksRaw] = await Promise.all([
        Document.findOne({ _id: lockedIdHint, userId, hidden: false, deleted: false, status: { $in: ['Ready', 'Needs Review'] } })
          .select('_id name originalName type category summary topics concepts subjectArea createdAt expiry text')
          .lean(),
        Chunk.find({
          userId,
          docId: lockedIdHint,
          hidden: false,
          deleted: false,
          chunkKind: 'content',
          sourceQuality: { $ne: 'ocr_low_quality' },
        })
          .select('docId docName docType category pageNo pageNumber sectionTitle chunkIndex charStart charEnd textOriginal textNormalized summary topics concepts subjectArea language chunkKind sourceQuality')
          .sort({ pageNo: 1, chunkIndex: 1 })
          .lean(),
      ]);
      if (lockedDoc && lockedChunksRaw) {
        _lockedChunksCache.set(cacheKey, { ts: Date.now(), doc: lockedDoc, chunks: lockedChunksRaw });
      }
    }

    if (lockedDoc && lockedChunksRaw.length > 0) {
      const SECTION_HEADING_RX = /(?:^|\n)\s*(?:Q\s*#?\s*\d+\b|Question\s*(?:no\.?|#)?\s*\d+\b|Section\s*\d+\b|Part\s*[A-Z0-9]+\b)/gi;

      function splitIntoSectionSegments(text, initialSection) {
        const raw = String(text || '');
        const matches = Array.from(raw.matchAll(SECTION_HEADING_RX));
        if (matches.length === 0) {
          return [{ section: initialSection || 'S0', text: raw }];
        }
        const segs = [];
        let curSection = initialSection || 'S0';
        let cursor = 0;
        for (const m of matches) {
          const idx = m.index;
          const headingNorm = m[0].trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
          const qNum = headingNorm.match(/(?:q|questionno|question)(\d+)/);
          const nextSection = qNum ? `q${parseInt(qNum[1], 10)}` : headingNorm;
          if (idx > cursor) {
            const pre = raw.slice(cursor, idx).trim();
            // Text immediately before heading Q(k) belongs to Q(k-1), never to Q(k) itself
            const preSection = (qNum && curSection === nextSection && parseInt(qNum[1], 10) > 1)
              ? `q${parseInt(qNum[1], 10) - 1}`
              : curSection;
            if (pre) segs.push({ section: preSection, text: pre });
          }
          curSection = nextSection;
          cursor = idx;
        }
        const tail = raw.slice(cursor).trim();
        if (tail) segs.push({ section: curSection, text: tail });

        // Further split any segment that mixes a preceding leftover calculation with a new prose subsection
        const refined = [];
        for (const s of segs) {
          const paras = s.text.split(/\n{2,}/);
          if (paras.length <= 1) {
            refined.push(s);
          } else {
            for (const p of paras) {
              const trimmed = p.trim();
              if (trimmed) refined.push({ section: s.section, text: trimmed });
            }
          }
        }
        return refined;
      }

      let activeSection = 'S0';
      const sectionTopicSeen = new Map();
      const chunkSegments = lockedChunksRaw.map((ch) => {
        const segs = splitIntoSectionSegments(ch.textOriginal || '', activeSection);
        if (segs.length > 0) activeSection = segs[segs.length - 1].section;

        const scoredSegs = segs.map((seg) => {
          const textL = seg.text.toLowerCase();
          const tokens = textL.match(/[\p{L}\p{N}]{3,}/gu) || [];
          let topicHits = 0;
          for (const qt of qContentTerms) {
            if (textL.includes(qt)) {
              topicHits += 2;
            } else if (tokens.some((t) => phoneticSkeleton(t) === phoneticSkeleton(qt) || (qt.length >= 6 && Math.abs(t.length - qt.length) <= 2 && editDistance(t, qt, 2) <= 2))) {
              topicHits += 1.5;
            }
          }
          const priorSectionTopic = sectionTopicSeen.get(seg.section) || 0;
          if (topicHits > priorSectionTopic) {
            sectionTopicSeen.set(seg.section, topicHits);
          }
          const hasMatrix = /\[\s*-?\d+\s+-?\d+/.test(textL);
          const eqMatches = textL.match(/(?:=\s*-?\d|\d+\s*\/\s*\d+|->\s*-?\d+(?:\.\d+)?|\[\s*\d+\s+\d+\s+\d+\s*\]|(?:mean|median|midpoint|sum|tmean|sorted\s+value)\s*[=:]|(?:fifth|middle)\s+value\s+is\s+\d+)/gi) || [];
          const equationCount = eqMatches.length;
          const hasEquation = equationCount > 0;
          const hasCalc = hasEquation || /(?:=|=>|->|\[\s*\d|\d+\.\d+|mean|median|midpoint|sum|total\s*marks|due\s*date)/i.test(textL);
          return { ...seg, topicHits, priorSectionTopic, hasMatrix, hasEquation, equationCount, hasCalc };
        });

        return { ch, scoredSegs };
      });

      // Score each chunk by its best single section segment (causal forward-only topic propagation)
      const scoredChunks = chunkSegments.map(({ ch, scoredSegs }) => {
        let bestSegScore = 0;
        for (const seg of scoredSegs) {
          const sameSectionTopic = seg.topicHits > 0 ? seg.topicHits : seg.priorSectionTopic * 0.9;
          const matrixBonus = wantsMatrix && seg.hasMatrix ? 12.0 : (wantsNumerical && seg.hasMatrix && sameSectionTopic > 0 ? 3.0 : 0);
          const eqBonus = !wantsMatrix && wantsNumerical && sameSectionTopic > 0
            ? (seg.hasEquation ? Math.min(8.5, 2.5 + seg.equationCount * 1.5) : (seg.hasCalc ? 2.0 : 0))
            : 0;
          const segScore = sameSectionTopic + matrixBonus + eqBonus;
          if (segScore > bestSegScore) bestSegScore = segScore;
        }
        const total = bestSegScore;
        const pageNo = ch.pageNumber || ch.pageNo || 1;
        return {
          ...ch,
          pageNo,
          pageNumber: pageNo,
          denseScore: Number(Math.min(0.95, 0.65 + total * 0.03).toFixed(3)),
          _localScore: total,
        };
      });

      scoredChunks.sort((a, b) => b._localScore - a._localScore);
      const topChunks = scoredChunks.slice(0, 6);
      const { text: _omit, ...docMeta } = lockedDoc;
      docMeta.docRole = ClassifierService.detectDocumentRole(String(lockedDoc.text || '').slice(0, 3500), lockedDoc.name, lockedDoc.originalName);

      const grp = {
        docId: lockedIdHint,
        docName: lockedDoc.name || 'Document',
        category: lockedDoc.category || 'Other',
        docType: lockedDoc.type || 'Document',
        docMetadata: docMeta,
        bestChunk: topChunks[0],
        bestEvidenceChunk: topChunks[0],
        chunks: topChunks,
        maxDenseScore: topChunks[0].denseScore || 0.85,
        boostedScore: 0.95,
        rerankScore: 3,
        namedTitleMatch: true,
        queryRole,
      };
      traceService.addStage('stage3_retrieval', { source: 'locked_doc_direct', docId: lockedIdHint, chunks: topChunks.length });
      return {
        docs: [grp],
        chunks: topChunks,
        maxDenseScore: grp.maxDenseScore,
        confidence: 0.9,
        passedGate: true,
        variants: [resolvedQuery || rawText],
      };
    }
  }

  const variants = rawVariants.map((v) => String(v || '').trim()).filter(Boolean).slice(0, 4);
  while (variants.length < 4) variants.push(variants[variants.length - 1] || resolvedQuery || String(rawText || '').trim());

  if (variants.length === 0) {
    return { docs: [], chunks: [], maxDenseScore: 0, confidence: 0, passedGate: false, variants: [] };
  }

  // Parallel hybrid retrieval across variants with strict 900ms dense timeout
  const settled = await Promise.allSettled(
    variants.map((v) => HybridSearchService.search(v, userId, { limit: limitPerVariant, intent: understanding.intent, denseTimeoutMs: 900 }))
  );
  const retrievalErrors = settled.filter((r) => r.status === 'rejected').map((r) => r.reason?.message || 'Retrieval failed');
  const variantResponses = settled.filter((r) => r.status === 'fulfilled').map((r) => r.value);
  const variantDebug = settled.map((r, idx) => {
    if (r.status === 'rejected') {
      return { variant: variants[idx], status: 'rejected', error: r.reason?.message || 'retrieval_failed' };
    }
    const results = r.value.results || [];
    return {
      variant: variants[idx],
      status: 'ok',
      returned: results.length,
      maxDenseScore: r.value.maxDenseScore || 0,
      topChunks: results.slice(0, 5).map((c) => ({
        chunkId: c._id ? String(c._id) : '',
        docId: c.docId ? String(c.docId) : '',
        docName: c.docName || '',
        denseScore: c.denseScore || 0,
        bm25Score: c.bm25Score || 0,
      })),
    };
  });
  const chunkVariantMap = new Map();
  settled.forEach((r, idx) => {
    if (r.status !== 'fulfilled') return;
    for (const c of (r.value.results || [])) {
      const id = c._id ? String(c._id) : '';
      if (!id) continue;
      if (!chunkVariantMap.has(id)) chunkVariantMap.set(id, []);
      const list = chunkVariantMap.get(id);
      if (!list.includes(variants[idx])) list.push(variants[idx]);
    }
  });
  if (!variantResponses.length && retrievalErrors.length) {
    traceService.setTraceField('retrieval', { variants, variantDebug, retrievalError: true, retrievalErrors, relaxed });
    return { docs: [], chunks: [], maxDenseScore: 0, confidence: 0, passedGate: false, variants, retrievalError: true, retrievalErrors };
  }

  let maxDenseScore = 0;
  const rankedLists = [];
  for (const resp of variantResponses) {
    if (resp.maxDenseScore > maxDenseScore) maxDenseScore = resp.maxDenseScore;
    const list = (resp.results || []).map((chunk, idx) => ({
      id: chunk._id ? chunk._id.toString() : `${chunk.docId}:${idx}`,
      item: chunk,
      rank: idx,
    }));
    if (list.length > 0) rankedLists.push(list);
  }

  if (rankedLists.length === 0) {
    traceService.setTraceField('retrieval', { variants, variantDebug, rankedLists: 0, relaxed, passedGate: false });
    return { docs: [], chunks: [], maxDenseScore: 0, confidence: 0, passedGate: false, variants };
  }

  const merged = HybridSearchService.reciprocalRankFusion(rankedLists, ragConfig.retrieval.rrfK);

  // Soft entity boosts (never hard filter, except explicit date range below)
  const targetCategory = (entities.category || '').toLowerCase();
  const docTypes = (entities.doc_types || []).map((t) => t.toLowerCase());
  const personOrOrg = (entities.person_or_org || '').toLowerCase();

  // Group chunks by document (keep top 2 chunks per doc, track best score)
  const docGroups = new Map();
  for (const entry of merged) {
    const ch = entry.item;
    const docId = ch.docId ? ch.docId.toString() : '';
    if (!docId) continue;

    let boost = 0;
    const nameL = (ch.docName || '').toLowerCase();
    const catL = (ch.category || '').toLowerCase();
    const typeL = (ch.docType || '').toLowerCase();
    const textL = (ch.textOriginal || '').toLowerCase();

    if (targetCategory && catL === targetCategory) boost += 0.015;
    for (const dt of docTypes) {
      if (nameL.includes(dt) || typeL.includes(dt) || textL.includes(dt)) {
        boost += 0.02;
        break;
      }
    }
    if (personOrOrg && (nameL.includes(personOrOrg) || textL.includes(personOrOrg))) {
      boost += 0.02;
    }
    // Strong filename/title coverage keeps named-document queries ranked above conceptually similar documents.
    const titleCoverage = titleMatchCoverage(`${rawText || ''} ${resolvedQuery || ''}`, ch.docName || '');
    if (titleCoverage >= 0.66) boost += 0.08 * titleCoverage;
    else if (titleCoverage >= 0.45) boost += 0.03 * titleCoverage;

    // Tier-0 locked document boost & same-domain collision penalty
    const lockedDocId = understanding.lockedDocId ? String(understanding.lockedDocId) : '';
    if (lockedDocId) {
      if (docId === lockedDocId) boost += 0.35;
      else boost -= 0.08;
    }

    const pageNo = ch.pageNumber || ch.pageNo || 1;
    ch.pageNo = pageNo;
    ch.pageNumber = pageNo;

    const boostedScore = entry.rrfScore + boost + (ch.denseScore || 0) * 0.02;
    if (!docGroups.has(docId)) {
      docGroups.set(docId, {
        docId,
        docName: ch.docName || 'Document',
        category: ch.category || 'Other',
        docType: ch.docType || 'Document',
        bestChunk: ch,
        bestEvidenceChunk: (ch.chunkKind || 'content') === 'content' ? ch : null,
        chunks: [ch],
        maxDenseScore: ch.denseScore || 0,
        boostedScore,
      });
    } else {
      const grp = docGroups.get(docId);
      const hasPageAlready = grp.chunks.some((existing) => (existing.pageNumber || existing.pageNo || 1) === pageNo);
      if (ch.chunkKind === 'content' && !grp.chunks.some((existing) => existing.chunkKind === 'content')) grp.chunks.unshift(ch);
      else if (grp.chunks.length < 3 && (!hasPageAlready || grp.chunks.length < 2)) grp.chunks.push(ch);
      if (ch.chunkKind === 'content' && (!grp.bestEvidenceChunk || (ch.denseScore || 0) > (grp.bestEvidenceChunk.denseScore || 0))) grp.bestEvidenceChunk = ch;
      if ((ch.denseScore || 0) > grp.maxDenseScore) grp.maxDenseScore = ch.denseScore || 0;
      if (boostedScore > grp.boostedScore) grp.boostedScore = boostedScore;
    }
  }

  let docList = Array.from(docGroups.values());

  // If Tier-0 locked a document, guarantee its content chunks are present even if dense/BM25 missed it
  const lockedId = understanding.lockedDocId ? String(understanding.lockedDocId) : '';
  if (lockedId && !docGroups.has(lockedId)) {
    const lockedDoc = await Document.findOne({ _id: lockedId, userId, hidden: false, deleted: false }).select('_id name type category').lean();
    if (lockedDoc) {
      const lockedChunks = await Chunk.find({
        userId,
        docId: lockedDoc._id,
        hidden: false,
        deleted: false,
        chunkKind: 'content',
        sourceQuality: { $ne: 'ocr_low_quality' },
      })
        .select('docId docName docType category pageNo pageNumber sectionTitle chunkIndex charStart charEnd textOriginal textNormalized summary topics concepts subjectArea language chunkKind sourceQuality')
        .sort({ chunkIndex: 1 })
        .limit(4)
        .lean();
      if (lockedChunks.length > 0) {
        const best = lockedChunks[0];
        const grp = {
          docId: lockedId,
          docName: lockedDoc.name || best.docName || 'Document',
          category: lockedDoc.category || best.category || 'Other',
          docType: lockedDoc.type || best.docType || 'Document',
          bestChunk: best,
          bestEvidenceChunk: best,
          chunks: lockedChunks.slice(0, 3),
          maxDenseScore: 0.75,
          boostedScore: 0.5,
          namedTitleMatch: true,
        };
        docGroups.set(lockedId, grp);
        docList.unshift(grp);
      }
    }
  }

  // Named-document supplement: if the query clearly matches an active document's filename
  // (e.g. "regulation of cholesterol and complex lipid notes"), ensure its content chunks are
  // candidates even when dense/BM25 fusion ranked its chunks below the per-variant cutoff.
  const namedQueryText = `${rawText || ''} ${resolvedQuery || ''}`;
  const allActiveDocs = await Document.find({
    userId,
    hidden: false,
    deleted: false,
    // 'Needs Review' documents can still contain quality-gated, chunked pages (e.g. mostly
    // scanned notes with a few unreadable pages); do not hide their valid chunks from search.
    status: { $in: ['Ready', 'Needs Review'] },
  })
    .select('_id name docType type category')
    .lean();
  const namedMatches = allActiveDocs
    .map((doc) => ({ doc, coverage: titleMatchCoverage(namedQueryText, doc.name || '') }))
    .filter(({ doc, coverage }) => coverage >= 0.66 && !docGroups.has(String(doc._id)))
    .sort((a, b) => b.coverage - a.coverage)
    .slice(0, 2);
  for (const { doc: namedDoc, coverage } of namedMatches) {
    const namedChunks = await Chunk.find({
      userId,
      docId: namedDoc._id,
      hidden: false,
      deleted: false,
      chunkKind: 'content',
      sourceQuality: { $ne: 'ocr_low_quality' },
    })
      .select('docId docName docType category pageNo chunkIndex charStart charEnd textOriginal textNormalized summary topics concepts subjectArea language chunkKind sourceQuality denseScore bm25Score')
      .sort({ chunkIndex: 1 })
      .limit(2)
      .lean();
    if (!namedChunks.length) continue;
    const best = namedChunks[0];
    const seededBoost = 0.12 + 0.05 * coverage;
    const group = {
      docId: String(namedDoc._id),
      docName: namedDoc.name || best.docName || 'Document',
      category: namedDoc.category || best.category || 'Other',
      docType: namedDoc.type || best.docType || 'Document',
      bestChunk: best,
      bestEvidenceChunk: best,
      chunks: namedChunks.slice(0, 2),
      maxDenseScore: best.denseScore || 0.5,
      boostedScore: seededBoost,
      namedTitleMatch: true,
      titleCoverage: Number(coverage.toFixed(3)),
    };
    docGroups.set(group.docId, group);
    docList.push(group);
  }

  const missingEvidenceIds = docList.filter((doc) => !doc.chunks.some((chunk) => (chunk.chunkKind || 'content') === 'content')).map((doc) => doc.docId);
  if (missingEvidenceIds.length) {
    const contentChunks = await Chunk.find({ userId, docId: { $in: missingEvidenceIds }, hidden: false, deleted: false, chunkKind: 'content' })
      .select('docId docName docType category pageNo charStart charEnd textOriginal textNormalized summary topics concepts subjectArea language chunkKind')
      .sort({ docId: 1, chunkIndex: 1 })
      .lean();
    for (const chunk of contentChunks) {
      const group = docGroups.get(String(chunk.docId));
      if (group && !group.chunks.some((item) => (item.chunkKind || 'content') === 'content')) {
        group.chunks.push(chunk);
        group.bestEvidenceChunk = chunk;
      }
    }
  }
  // Role-aware & primary-topic guard + best-chunk snippet selection
  const { detectQueryRoleIntent, extractQueryQualifiers, normalizeQueryDeterministic, phoneticSkeleton, editDistance } = require('./entityLock');
  const queryRole = detectQueryRoleIntent(`${rawText || ''} ${resolvedQuery || ''}`);
  const normInfo = normalizeQueryDeterministic(`${rawText || ''} ${resolvedQuery || ''}`, []);
  const qContentTerms = extractQueryQualifiers(normInfo, []);
  const wantsNumerical = /\b(numerical|mean|median|midpoint|sum|matrix|calculate|calculation|value|marks|due date|translation|rotation|tx|ty)\b/i.test(`${rawText || ''} ${resolvedQuery || ''}`);

  function scoreChunkForQuery(ch) {
    if (!ch || (ch.chunkKind || 'content') !== 'content') return -1;
    const textL = String(ch.textOriginal || '').toLowerCase();
    const tokens = textL.match(/[\p{L}\p{N}]{3,}/gu) || [];
    let hits = 0;
    for (const qt of qContentTerms) {
      if (textL.includes(qt)) {
        hits += 2;
      } else if (tokens.some((t) => phoneticSkeleton(t) === phoneticSkeleton(qt) || (qt.length >= 6 && Math.abs(t.length - qt.length) <= 2 && editDistance(t, qt, 2) <= 2))) {
        hits += 1.5;
      }
    }
    if (wantsNumerical && /(?:=|=>|\[\s*\d|\d+\.\d+|mean|median|midpoint|sum|total\s*marks|due\s*date)/i.test(textL)) {
      hits += 2.5;
    }
    return hits + (ch.denseScore || 0) * 0.5;
  }

  for (const grp of docList) {
    const contentChunks = (grp.chunks || []).filter((c) => (c.chunkKind || 'content') === 'content');
    if (contentChunks.length > 0) {
      contentChunks.sort((a, b) => scoreChunkForQuery(b) - scoreChunkForQuery(a));
      grp.bestEvidenceChunk = contentChunks[0];
    }
  }

  const activeDocs = await Document.find({
    _id: { $in: docList.map((doc) => doc.docId) },
    userId,
    hidden: false,
    deleted: false,
    status: { $in: ['Ready', 'Needs Review'] },
  })
    .select('_id name originalName type category summary topics concepts subjectArea createdAt expiry text')
    .lean();
  const activeById = new Map(activeDocs.map((doc) => [String(doc._id), doc]));
  const rawLower = String(rawText || resolvedQuery || '').toLowerCase();
  const wantsOldDocs = /\b(last year|pichl[ey] saal|saal pehl[ey]|6 months|puran[ai]|old|earlier|first)\b/i.test(rawLower);
  const sixMonthsMs = 150 * 24 * 60 * 60 * 1000;
  const ClassifierService = require('../classifierService');

  docList = docList.filter((group) => {
    const doc = activeById.get(group.docId);
    if (!doc) return false;
    const headText = String(doc.text || '').slice(0, 3500);
    const docRole = ClassifierService.detectDocumentRole(headText, doc.name, doc.originalName);
    const { text: _omit, ...docMeta } = doc;
    group.docMetadata = { ...docMeta, docRole };
    group.docName = doc.name || group.docName;
    group.docType = doc.type || group.docType;
    group.category = doc.category || group.category;

    if (queryRole && docRole !== 'general') {
      if (docRole === queryRole) group.boostedScore += 0.28;
      else if (
        (queryRole === 'question_paper' && docRole === 'solved_submission') ||
        (queryRole === 'solved_submission' && docRole === 'question_paper')
      ) {
        group.boostedScore -= 0.22;
      }
    }

    // Cross-domain collision guard: measure primary-topic overlap between query content terms and doc
    const docHay = `${doc.name} ${doc.summary || ''} ${(doc.topics || []).join(' ')} ${group.bestEvidenceChunk?.textOriginal || ''}`.toLowerCase();
    const topicHits = qContentTerms.filter((qt) =>
      docHay.includes(qt) || (docHay.match(/[\p{L}\p{N}]{4,}/gu) || []).some((t) => phoneticSkeleton(t) === phoneticSkeleton(qt))
    ).length;
    group.topicOverlap = topicHits;
    if (qContentTerms.length >= 2 && topicHits === 0) {
      group.boostedScore -= 0.30;
    }

    // Flexible long-term upload-time ranking signal (never rejects docs)
    if (wantsOldDocs && doc.createdAt) {
      const ageMs = Date.now() - new Date(doc.createdAt).getTime();
      if (ageMs >= sixMonthsMs) group.boostedScore += 0.015;
    }
    return true;
  });

  // Drop zero-overlap cross-domain collisions whenever at least one doc has genuine topic overlap
  if (qContentTerms.length >= 2 && docList.some((g) => (g.topicOverlap || 0) >= 1)) {
    docList = docList.filter((g) => (g.topicOverlap || 0) >= 1 || (lockedId && g.docId === lockedId));
  }

  // Hard filter only when explicit dates were requested
  if (entities.date_from || entities.date_to) {
    const docIds = docList.map((d) => d.docId);
    const dbDocs = await Document.find({
      _id: { $in: docIds },
      userId,
      hidden: false,
      deleted: false,
    })
      .select('_id createdAt expiry')
      .lean();
    const validIds = new Set();
    const fromMs = entities.date_from ? Date.parse(entities.date_from) : null;
    const toMs = entities.date_to ? Date.parse(entities.date_to) : null;
    for (const dbDoc of dbDocs) {
      const targetDate = dbDoc.expiry || dbDoc.createdAt;
      if (!targetDate) continue;
      const ms = new Date(targetDate).getTime();
      if (fromMs && !isNaN(fromMs) && ms < fromMs) continue;
      if (toMs && !isNaN(toMs) && ms > toMs) continue;
      validIds.add(String(dbDoc._id));
    }
    if (validIds.size > 0) {
      docList = docList.filter((d) => validIds.has(d.docId));
    }
  }

  docList.sort((a, b) => b.boostedScore - a.boostedScore);
  const top12Docs = docList.slice(0, 12);

  // LLM rerank over top 12 docs (skip when Tier-0 already locked the exact document)
  const rerankedDocs = (skipRerank || lockedId)
    ? top12Docs.map((d) => ({ ...d, rerankScore: d.docId === lockedId ? 3 : 1 }))
    : await rerank(resolvedQuery, top12Docs, understanding.topic_expansion || []);

  const gate = relaxed
    ? Math.max(0.25, ragConfig.retrieval.confidenceGateThreshold - 0.1)
    : ragConfig.retrieval.confidenceGateThreshold;

  const topRerank = rerankedDocs.length > 0 ? rerankedDocs[0].rerankScore : 0;
  const confidence = Math.min(1, Math.round((maxDenseScore * 0.7 + (topRerank / 3) * 0.3) * 100) / 100);

  // Also allow keyword/doc_type match boost if embeddings are local feature hash
  const hasDocTypeMatch =
    rerankedDocs.length > 0 &&
    docTypes.some((dt) => (rerankedDocs[0].docName || '').toLowerCase().includes(dt));

  const qTokensForGate = (String(rawText || resolvedQuery || '').toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []);
  const topEvidenceText = (rerankedDocs[0]?.bestEvidenceChunk?.textOriginal || '').toLowerCase();
  const topBm25Score = rerankedDocs[0]?.bestEvidenceChunk?.bm25Score || 0;
  const lexicalTermHits = qTokensForGate.filter((t) => topEvidenceText.includes(t)).length;

  const passedGate = rerankedDocs.length > 0 && (
    maxDenseScore >= gate || (hasDocTypeMatch && maxDenseScore >= gate - 0.15) ||
    (lockedId && rerankedDocs.some((d) => d.docId === lockedId && d.bestEvidenceChunk)) ||
    (topBm25Score >= 0.9 && lexicalTermHits >= Math.min(2, qTokensForGate.length)) ||
    (rerankedDocs[0].bestEvidenceChunk && titleMatchCoverage(`${rawText || ''} ${resolvedQuery}`, rerankedDocs[0].docName) >= 0.66)
  );

  const flatChunks = [];
  const seenChunkIds = new Set();
  for (const d of rerankedDocs.slice(0, 5)) {
    for (const ch of d.chunks) {
      if ((ch.chunkKind || 'content') === 'content') {
        const cid = String(ch._id || `${d.docId}:${ch.chunkIndex}`);
        if (!seenChunkIds.has(cid)) {
          seenChunkIds.add(cid);
          flatChunks.push(ch);
        }
      }
    }
  }

  // Neighbor chunk expansion for top 2 documents so surrounding context is preserved
  if (rerankedDocs.length > 0 && flatChunks.length > 0 && flatChunks.length < 8) {
    const neighborQueries = [];
    for (const topDoc of rerankedDocs.slice(0, 2)) {
      const anchor = topDoc.bestEvidenceChunk || topDoc.chunks.find((c) => (c.chunkKind || 'content') === 'content');
      if (anchor && typeof anchor.chunkIndex === 'number') {
        neighborQueries.push({
          docId: topDoc.docId,
          chunkIndex: { $in: [Math.max(0, anchor.chunkIndex - 1), anchor.chunkIndex + 1] },
        });
      }
    }
    if (neighborQueries.length > 0) {
      const neighbors = await Chunk.find({
        userId,
        hidden: false,
        deleted: false,
        chunkKind: 'content',
        $or: neighborQueries,
      })
        .select('docId docName docType category pageNo chunkIndex charStart charEnd textOriginal textNormalized chunkKind')
        .lean();
      for (const n of neighbors) {
        const cid = String(n._id);
        if (!seenChunkIds.has(cid)) {
          seenChunkIds.add(cid);
          flatChunks.push(n);
        }
      }
    }
  }

  const retrievalSummary = {
    relaxed,
    variants,
    variantDebug,
    rankedLists: rankedLists.length,
    maxDenseScore,
    confidence,
    passedGate,
    topRerank,
    docs: rerankedDocs.slice(0, 5).map((d) => ({
      docId: d.docId,
      docName: d.docName,
      rerankScore: d.rerankScore,
      boostedScore: Number((d.boostedScore || 0).toFixed(4)),
    })),
    chunks: flatChunks.map((ch) => ({
      chunkId: ch._id ? String(ch._id) : '',
      docId: ch.docId ? String(ch.docId) : '',
      docName: ch.docName || '',
      pageNo: ch.pageNo || 1,
      sourceQuality: ch.sourceQuality || 'text_clean',
      denseScore: ch.denseScore || 0,
      bm25Score: ch.bm25Score || 0,
      variants: chunkVariantMap.get(String(ch._id)) || [],
    })),
  };
  const prior = traceService.currentTrace()?.retrieval;
  // Preserve the strict attempt when the relaxed fallback overwrites the trace.
  traceService.setTraceField('retrieval', prior && !relaxed && prior.relaxed !== undefined && prior.relaxed !== relaxed
    ? retrievalSummary
    : retrievalSummary);
  traceService.addStage('stage3_retrieval', {
    relaxed,
    variants,
    maxDenseScore,
    confidence,
    passedGate,
    docsReturned: rerankedDocs.length,
    chunks: flatChunks.length,
  });
  console.log(
    `[Retrieval] relaxed=${relaxed ? 1 : 0} variants=${JSON.stringify(variants)} passedGate=${passedGate ? 1 : 0} maxDense=${maxDenseScore.toFixed(3)} docs=${rerankedDocs.length} chunks=${flatChunks.length}`
  );

  return {
    docs: rerankedDocs,
    chunks: flatChunks,
    maxDenseScore,
    confidence,
    passedGate,
    variants,
    retrievalError: variantResponses.length === 0 && retrievalErrors.length > 0,
    retrievalErrors,
  };
}

module.exports = { retrieveCandidates, titleMatchCoverage };
