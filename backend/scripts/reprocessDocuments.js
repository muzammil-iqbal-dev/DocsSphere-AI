#!/usr/bin/env node
require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });
const mongoose = require('mongoose');
const Document = require('../src/models/Document');
const OcrService = require('../src/services/ocrService');
const SearchService = require('../src/services/searchService');
const Preview = require('../src/services/previewService');
const ClassifierService = require('../src/services/classifierService');
const { indexDocument } = require('../src/services/semanticIndexService');

async function run() {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required.');
  await mongoose.connect(process.env.MONGODB_URI);
  const target = process.argv[2];
  const query = target
    ? (/^[a-f\d]{24}$/i.test(target) ? { _id: target } : { originalName: target })
    : { deleted: false };
  const docs = await Document.find(query).sort({ _id: 1 });

  for (const doc of docs) {
    try {
      await Document.updateOne({ _id: doc._id }, { $set: { status: 'Processing' } });
      if (!String(doc.text || '').trim()) {
        const extracted = await OcrService.extractText(doc.filePath, doc.mimeType);
        if (extracted.status === 'Failed' || !String(extracted.text || '').trim()) {
          doc.status = 'Failed';
          doc.ocrConfidence = 0;
          doc.summary = extracted.error || 'File could not be opened or text could not be extracted.';
          await doc.save();
          console.error(`FAILED ${doc.originalName}: ${extracted.error || 'no text extracted'}`);
          continue;
        }
        doc.text = extracted.text;
        doc.pages = extracted.structuredPages || [{ index: 1, title: 'Page 1', text: extracted.text, blocks: [{ type: 'paragraph', text: extracted.text }] }];
        doc.pageCount = doc.pages.length;
        doc.ocrConfidence = extracted.confidence || doc.ocrConfidence;
        const analysis = ClassifierService.analyze(doc.text, doc.originalName);
        if (!doc.manuallyClassified) {
          doc.category = analysis.category || doc.category;
          doc.type = analysis.type || doc.type;
          doc.author = analysis.author || doc.author;
        }
        if (analysis.expiry) doc.expiry = analysis.expiry;
        if (!doc.manuallyClassified) doc.name = analysis.suggestedName || doc.name;
      }

      const legacy = SearchService.prepareDocumentChunks(doc.text);
      doc.chunks = legacy.chunks;
      doc.searchIndex = legacy.searchIndex;
      doc.docVersion = (doc.docVersion || 0) + 1;
      await doc.save();

      try {
        const rendered = await Preview.generateDocumentPreviews(doc.filePath, doc.mimeType, doc._id);
        doc.previewStatus = rendered.pageCount ? 'ready' : doc.previewStatus;
        if (rendered.pageCount) doc.pageCount = rendered.pageCount;
        doc.previewError = '';
      } catch (error) {
        // Preview is an auxiliary feature; it does not make successful text indexing fail.
        console.warn(`[Reprocess] Preview skipped for ${doc._id}: ${error.message}`);
      }

      await indexDocument(doc);
      console.log(`READY ${doc.originalName}: pages=${doc.pageCount}`);
    } catch (error) {
      await Document.updateOne({ _id: doc._id }, { $set: { status: 'Pending Index' } });
      console.error(`PENDING INDEX ${doc.originalName}: ${error.message}`);
    }
  }
  await mongoose.disconnect();
}

run().catch(async (error) => {
  console.error(`Reprocess failed: ${error.message}`);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
