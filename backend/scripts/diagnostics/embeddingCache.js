// Shared on-disk embedding cache for diagnostic scripts (avoids repeat Gemini calls).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const CACHE_PATH = path.join(__dirname, '../../../docs/diagnostics/_embedding_cache.json');

function loadCache() {
  try {
    return JSON.parse(fs.readFileSync(CACHE_PATH, 'utf8'));
  } catch (_) {
    return {};
  }
}

function saveCache(cache) {
  try {
    fs.mkdirSync(path.dirname(CACHE_PATH), { recursive: true });
    fs.writeFileSync(CACHE_PATH, JSON.stringify(cache), 'utf8');
  } catch (_) {}
}

function keyFor(model, text) {
  // Matches embeddingProvider's opt-in disk cache key format: model:dim:q|d:sha1(text).
  const [flag, ...rest] = String(text || '').split(':');
  const payload = rest.join(':');
  return `${model}:${'768'}:${flag}:${crypto.createHash('sha1').update(payload).digest('hex')}`;
}

async function embedTextCached(provider, text, { isQuery = false } = {}) {
  const model = provider.getModelInfo().model;
  const cache = loadCache();
  const flagText = `${isQuery ? 'q' : 'd'}:${text}`;
  const key = keyFor(model, flagText);
  const legacyKey = `${model}:${crypto.createHash('sha1').update(flagText).digest('hex')}`;
  if (Array.isArray(cache[key])) return cache[key];
  if (Array.isArray(cache[legacyKey])) {
    cache[key] = cache[legacyKey];
    saveCache(cache);
    return cache[key];
  }
  const vec = isQuery ? await provider.embedQuery(text) : await provider.embedDocument(text);
  cache[key] = vec;
  saveCache(cache);
  return vec;
}

module.exports = { embedTextCached, CACHE_PATH };
