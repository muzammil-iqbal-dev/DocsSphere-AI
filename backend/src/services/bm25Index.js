const MiniSearch = require('minisearch');
const Chunk = require('../models/Chunk');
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

  ms.addAll(rows.map((row) => ({
    id: String(row._id),
    text: [row.textNormalized || row.textOriginal || '', row.subjectArea || '', row.subject || ''].filter(Boolean).join(' '),
    docName: row.docName || '',
    summary: row.summary || '',
    topics: Array.isArray(row.topics) ? row.topics.join(' ') : '',
    concepts: Array.isArray(row.concepts) ? row.concepts.join(' ') : '',
  })));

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
  return ms.search(query).slice(0, limit).map((hit) => byId.get(hit.id)).filter(Boolean);
}

function invalidate(userId) {
  cache.delete(String(userId));
}

module.exports = { searchBM25, invalidate, tokenize };
