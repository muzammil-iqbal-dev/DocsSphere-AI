#!/usr/bin/env node
require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });
const mongoose = require('mongoose');
const Document = require('../src/models/Document');
const OcrService = require('../src/services/ocrService');
const SearchService = require('../src/services/searchService');
const ChunkingService = require('../src/services/chunkingService');
const { getEmbeddingProvider } = require('../src/providers/embeddingProvider');
const { getVectorStoreProvider } = require('../src/providers/vectorStoreProvider');
const Preview = require('../src/services/previewService');
const ClassifierService = require('../src/services/classifierService');

async function run() {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required.');
  await mongoose.connect(process.env.MONGODB_URI);
  const target = process.argv[2];
  const query = target
    ? (/^[a-f\d]{24}$/i.test(target) ? { _id: target } : { originalName: target })
    : { deleted: false };
  const docs = await Document.find(query);
  for (const doc of docs) {
    const extracted = await OcrService.extractText(doc.filePath, doc.mimeType);
    if (extracted.status === 'Failed') { console.error(`FAIL ${doc.originalName}: ${extracted.error}`); continue; }
    doc.text = extracted.text;
    const analysis = ClassifierService.analyze(doc.text, doc.originalName);
    doc.category = analysis.category;
    doc.type = analysis.type;
    doc.author = analysis.author;
    doc.expiry = analysis.expiry;
    doc.summary = analysis.summary;
    doc.name = analysis.suggestedName;
    doc.pages = extracted.structuredPages || [{ index: 1, title: 'Page 1', text: extracted.text, blocks: [{ type: 'paragraph', text: extracted.text }] }];
    doc.pageCount = doc.pages.length; doc.previewStatus = 'pending'; doc.previewError = ''; doc.docVersion += 1;
    doc.searchIndex = SearchService.prepareDocumentChunks(doc.text).searchIndex;
    await doc.save();
    Preview.deletePreviewAssets(doc._id);
    try {
      const rendered = await Preview.generateDocumentPreviews(doc.filePath, doc.mimeType, doc._id);
      doc.previewStatus = rendered.pageCount ? 'ready' : 'failed'; doc.pageCount = rendered.pageCount || doc.pageCount;
    } catch (error) { doc.previewStatus = 'failed'; doc.previewError = error.message; }
    const provider = getVectorStoreProvider();
    await provider.deleteDocumentChunks(doc._id, doc.userId);
    const chunks = ChunkingService.createChunks(doc, doc.pages.map((p) => ({ pageNo: p.index, text: p.text })));
    for (const chunk of chunks) chunk.embedding = await getEmbeddingProvider().embedDocument(ChunkingService.buildEmbeddingText(chunk));
    await provider.upsertChunks(chunks); await doc.save();
    console.log(`${doc.previewStatus.toUpperCase()} ${doc.originalName}: pages=${doc.pageCount}`);
  }
  await mongoose.disconnect();
}
run().catch(async (error) => { console.error(`Reprocess failed: ${error.message}`); await mongoose.disconnect().catch(() => {}); process.exit(1); });
