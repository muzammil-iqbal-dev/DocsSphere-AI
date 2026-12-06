const MiniSearch = require('minisearch');
const Chunk = require('../models/Chunk');
const Document = require('../models/Document');
const ChunkingService = require('./chunkingService');

const cache = new Map();
const TTL = 60 * 1000;

const tokenize = (text) =>
  (ChunkingService.normalizeText(text || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || []);

async function getIndex(userId) {
  const key = String(userId);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.builtAt < TTL) return hit;

  const rows = await Chunk.find({ userId, hidden: false, deleted: false })
    .select('-embedding')
    .lean();
  const docIds = Array.from(new Set(rows.map((row) => String(row.docId))));
  const docs = await Document.find({ _id: { $in: docIds }, userId, hidden: false, deleted: false })
    .select('_id summary topics concepts subjectArea')
    .lean();
  const metadataByDoc = new Map(docs.map((doc) => [String(doc._id), doc]));

  const ms = new MiniSearch({
    idField: 'id',
    fields: ['text', 'docName', 'summary', 'topics', 'concepts'],
    tokenize,
    searchOptions: {
      boost: { docName: 2, summary: 1.5, topics: 1.4, concepts: 1.6 },
      fuzzy: 0.2,
      prefix: true,
    },
  });

  ms.addAll(rows.map((row) => {
    const metadata = metadataByDoc.get(String(row.docId)) || {};
    return {
      id: String(row._id),
      text: [row.textNormalized || row.textOriginal || '', row.docName || '', metadata.summary || '', metadata.subjectArea || '', (metadata.topics || []).join(' '), (metadata.concepts || []).join(' ')].filter(Boolean).join(' '),
      docName: row.docName || '',
      summary: metadata.summary || '',
      topics: Array.isArray(metadata.topics) ? metadata.topics.join(' ') : '',
      concepts: Array.isArray(metadata.concepts) ? metadata.concepts.join(' ') : '',
    };
  }));

  const entry = {
    ms,
    byId: new Map(rows.map((row) => [String(row._id), row])),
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
}

module.exports = { searchBM25, invalidate, tokenize };
