const Document = require('../models/Document');

async function retryPendingIndexDocs() {
  const docs = await Document.find({ status: 'Pending Index', deleted: false })
    .sort({ updatedAt: 1 })
    .limit(20);

  for (const doc of docs) {
    try {
      const { reindexDocumentForRetry } = require('./indexRetryWorker');
      await reindexDocumentForRetry(doc);
    } catch (error) {
      console.error(`[IndexRetry] doc=${doc._id} failed: ${error.message}`);
    }
  }

  return docs.length;
}

module.exports = { retryPendingIndexDocs };
