const MiniSearch = require('minisearch');
const Chunk = require('../models/Chunk');
const Document = require('../models/Document');
const ChunkingService = require('./chunkingService');
const ClassifierService = require('./classifierService');

const cache = new Map();
const catalogCache = new Map();
const TTL = 60 * 1000;

const tokenize = (text) =>
  (ChunkingService.normalizeText(text || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || []);

async function getLibraryCatalog(userId) {
  const key = String(userId);
  const hit = catalogCache.get(key);
  if (hit && Date.now() - hit.builtAt < TTL) return hit.docs;

  const [docs, counts] = await Promise.all([
    Document.find({ userId, hidden: false, deleted: false })
      .select('_id name originalName type category status docVersion summary topics concepts entities subjectArea pageCount previewStatus processingError ocrConfidence createdAt expiry text')
      .sort({ createdAt: -1 })
      .lean(),
    Chunk.aggregate([
      { $match: { userId: typeof userId === 'string' && /^[a-f0-9]{24}$/i.test(userId) ? new (require('mongoose').Types.ObjectId)(userId) : userId, hidden: false, deleted: false, chunkKind: { $ne: 'document_summary' }, sourceQuality: { $ne: 'ocr_low_quality' } } },
      { $group: { _id: '$docId', count: { $sum: 1 } } },
    ]),
  ]);
  const countMap = new Map(counts.map((c) => [String(c._id), c.count]));
  const enriched = docs.map((d) => {
    const headText = String(d.text || '').slice(0, 3500);
    const docRole = ClassifierService.detectDocumentRole(headText, d.name, d.originalName);
    const { text: _omit, ...rest } = d;
    return { ...rest, headText, docRole, chunkCount: countMap.get(String(d._id)) || 0 };
  });
  catalogCache.set(key, { docs: enriched, builtAt: Date.now() });
  return enriched;
}

async function getIndex(userId) {
  const key = String(userId);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.builtAt < TTL) return hit;

  // Low-quality OCR chunks are excluded from BM25 to avoid false-positive keyword matches on garbage text.
  const rows = await Chunk.find({
    userId,
    hidden: false,
    deleted: false,
    sourceQuality: { $ne: 'ocr_low_quality' },
  })
    .select('-embedding')
    .lean();
  const docIds = Array.from(new Set(rows.map((row) => String(row.docId))));
  const docs = await Document.find({ _id: { $in: docIds }, userId, hidden: false, deleted: false })
    .select('_id summary topics concepts subjectArea docVersion')
    .lean();
  const metadataByDoc = new Map(docs.map((doc) => [String(doc._id), doc]));

  // Keep only chunks matching the active document version
  const freshRows = rows.filter((row) => {
    const doc = metadataByDoc.get(String(row.docId));
    if (!doc) return false;
    return !doc.docVersion || !row.docVersion || Number(row.docVersion) === Number(doc.docVersion);
  });

  const ms = new MiniSearch({
    idField: 'id',
    fields: ['text', 'docName', 'headings', 'summary', 'topics', 'concepts'],
    tokenize,
    searchOptions: {
      boost: { docName: 3.0, headings: 2.0, summary: 1.5, topics: 1.4, concepts: 1.6 },
      fuzzy: 0.2,
      prefix: true,
    },
  });

  ms.addAll(freshRows.map((row) => {
    const metadata = metadataByDoc.get(String(row.docId)) || {};
    return {
      id: String(row._id),
      text: [row.textNormalized || row.textOriginal || '', row.docName || '', row.sectionTitle || row.parentSection || '', metadata.summary || '', metadata.subjectArea || '', (metadata.topics || []).join(' '), (metadata.concepts || []).join(' ')].filter(Boolean).join(' '),
      docName: row.docName || '',
      headings: row.sectionTitle || row.parentSection || '',
      summary: metadata.summary || '',
      topics: Array.isArray(metadata.topics) ? metadata.topics.join(' ') : '',
      concepts: Array.isArray(metadata.concepts) ? metadata.concepts.join(' ') : '',
    };
  }));

  const entry = {
    ms,
    byId: new Map(freshRows.map((row) => [String(row._id), row])),
    builtAt: Date.now(),
  };
  cache.set(key, entry);
  return entry;
}

async function searchBM25(query, userId, limit = 25) {
  const { ms, byId } = await getIndex(userId);
  const hits = ms.search(query);
  const maxScore = hits[0]?.score || 0;
  return hits.slice(0, limit).map((hit) => {
    const row = byId.get(hit.id);
    return row ? { ...row, bm25Score: maxScore ? hit.score / maxScore : 0, bm25RawScore: hit.score } : null;
  }).filter(Boolean);
}

function invalidate(userId) {
  cache.delete(String(userId));
  catalogCache.delete(String(userId));
  try {
    require('./assistant/queryCache').invalidateUserAnswers(userId);
  } catch (_) {}
}

module.exports = { searchBM25, getLibraryCatalog, invalidate, tokenize };
