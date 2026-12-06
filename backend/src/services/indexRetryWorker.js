const { indexDocument } = require('./semanticIndexService');

async function reindexDocumentForRetry(doc) {
  if (!doc.text || !doc.text.trim()) throw new Error('Cannot index document with empty text');
  return indexDocument(doc);
}

module.exports = { reindexDocumentForRetry };
