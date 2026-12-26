// Short-TTL Answer Cache keyed by userId + normalizedQuery + library version
const crypto = require('crypto');

const _cache = new Map();
const TTL_MS = 2 * 60 * 1000;
const MAX_ENTRIES = 300;

function makeKey(userId, normalizedQuery, catalogVersionKey) {
  const raw = `${userId}:${catalogVersionKey}:${String(normalizedQuery || '').trim().toLowerCase()}`;
  return crypto.createHash('sha1').update(raw).digest('hex');
}

function getCachedAnswer(userId, normalizedQuery, catalogVersionKey) {
  const k = makeKey(userId, normalizedQuery, catalogVersionKey);
  const hit = _cache.get(k);
  if (!hit) return null;
  if (Date.now() - hit.createdAt > TTL_MS) {
    _cache.delete(k);
    return null;
  }
  return hit.value;
}

function setCachedAnswer(userId, normalizedQuery, catalogVersionKey, value) {
  if (!value || value.type === 'unavailable' || value.retrievalError) return;
  const k = makeKey(userId, normalizedQuery, catalogVersionKey);
  if (_cache.size >= MAX_ENTRIES) {
    const oldest = _cache.keys().next().value;
    _cache.delete(oldest);
  }
  _cache.set(k, { createdAt: Date.now(), value });
}

function invalidateUserAnswers(userId) {
  // Catalog version key changes on upload/edit/delete, and we also prune on invalidate
  const prefix = String(userId);
  for (const [k, v] of _cache.entries()) {
    if (v?.value?.userId === prefix) _cache.delete(k);
  }
}

module.exports = { getCachedAnswer, setCachedAnswer, invalidateUserAnswers };
