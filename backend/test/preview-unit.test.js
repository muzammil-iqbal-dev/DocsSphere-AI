const { test } = require('node:test');
const assert = require('node:assert/strict');
const OcrService = require('../src/services/ocrService');
const PreviewService = require('../src/services/previewService');
const Document = require('../src/models/Document');
const Chunk = require('../src/models/Chunk');
const DocumentFact = require('../src/models/DocumentFact');
const Controller = require('../src/controllers/documentController');
const { GeminiEmbeddingProvider, LocalFeatureEmbeddingProvider } = require('../src/providers/embeddingProvider');
const { resetVectorStoreProviderCache } = require('../src/providers/vectorStoreProvider');
const { setLlmProviderOverride } = require('../src/services/assistant/llmHelper');

test('sanitizer strips XML tags and control characters', () => {
  assert.equal(OcrService.cleanExtractedSymbols('Hello <a:tblPr>table</a:tblPr>\u0001 world'), 'Hello table world');
});

test('missing LibreOffice path fails conversion cleanly', async () => {
  await assert.rejects(PreviewService.convertToPdfWithLibreOffice('x.docx', 'out', { sofficePath: 'Z:\\missing\\soffice.exe' }), /LibreOffice executable not found/);
});

test('rendered page count aligns structured pages without changing text', () => {
  const pages = PreviewService.alignPagesToCount([{ index: 7, title: 'Slide', text: 'Slide body', blocks: [] }], 3);
  assert.deepEqual(pages.map((p) => p.index), [1, 2, 3]);
  assert.equal(pages[0].text, 'Slide body');
  assert.equal(pages[2].text, '');
});

test('page image lookup is owner scoped', async () => {
  const original = Document.findOne;
  let query;
  Document.findOne = async (q) => { query = q; return null; };
  const response = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } };
  try {
    await Controller.getPageImage({ params: { id: 'doc', index: '1' }, query: {}, user: { id: 'owner-b' } }, response);
    assert.equal(response.statusCode, 404);
    assert.equal(String(query.userId), 'owner-b');
    assert.equal(query.hidden, false);
    assert.equal(query.deleted, false);
  } finally { Document.findOne = original; }
});

test('replace and reprocess keep document id and rebuild extracted content', async () => {
  const fs = require('fs'); const path = require('path');
  const Preview = require('../src/services/previewService');
  const tempDir = path.resolve(__dirname, '../uploads/.tmp'); fs.mkdirSync(tempDir, { recursive: true });
  const uploadPath = path.join(tempDir, `replacement-${Date.now()}.txt`); fs.writeFileSync(uploadPath, 'sample');
  const mongoose = require('mongoose'); const ownerId = new mongoose.Types.ObjectId();
  const doc = { _id: new mongoose.Types.ObjectId(), userId: ownerId, filePath: path.join(tempDir, 'old.txt'), originalName: 'old.txt', mimeType: 'text/plain', docVersion: 1, pages: [], text: '', save: async () => {} };
  const originals = { findOne: Document.findOne, updateOne: Document.updateOne, extractText: OcrService.extractText, generate: Preview.generateDocumentPreviews, deletePreview: Preview.deletePreviewAssets, deleteMany: Chunk.deleteMany, bulkWrite: Chunk.bulkWrite, factDelete: DocumentFact.deleteMany, factInsert: DocumentFact.insertMany, find: Chunk.find, geminiEmbed: GeminiEmbeddingProvider.prototype.embedQuery, localEmbed: LocalFeatureEmbeddingProvider.prototype.embedQuery, geminiDocumentEmbed: GeminiEmbeddingProvider.prototype.embedDocument, localDocumentEmbed: LocalFeatureEmbeddingProvider.prototype.embedDocument, geminiDocumentsEmbed: GeminiEmbeddingProvider.prototype.embedDocuments, localDocumentsEmbed: LocalFeatureEmbeddingProvider.prototype.embedDocuments, store: process.env.RAG_VECTOR_STORE, immediate: global.setImmediate };
  let extraction = { status: 'Ready', text: 'new replacement content', confidence: 99, pages: 1, structuredPages: [{ index: 1, title: 'Page 1', text: 'new replacement content', blocks: [] }] };
  Document.findOne = async () => doc; Document.updateOne = async () => ({}); OcrService.extractText = async () => extraction;
  Preview.generateDocumentPreviews = async () => ({ pageCount: 1 }); Preview.deletePreviewAssets = () => {};
  Chunk.deleteMany = async () => ({}); Chunk.bulkWrite = async () => ({}); DocumentFact.deleteMany = async () => ({}); DocumentFact.insertMany = async () => []; Chunk.find = async () => [];
  process.env.RAG_VECTOR_STORE = 'atlas'; resetVectorStoreProviderCache();
  setLlmProviderOverride({ getModelInfo: () => ({ provider: 'local_fallback', model: 'test-offline' }) });
  global.setImmediate = () => 0;
  GeminiEmbeddingProvider.prototype.embedQuery = async () => [0.1, 0.2]; LocalFeatureEmbeddingProvider.prototype.embedQuery = async () => [0.1, 0.2];
  GeminiEmbeddingProvider.prototype.embedDocument = async () => new Array(768).fill(0.1); LocalFeatureEmbeddingProvider.prototype.embedDocument = async () => new Array(768).fill(0.1);
  GeminiEmbeddingProvider.prototype.embedDocuments = async (texts) => texts.map(() => new Array(768).fill(0.1)); LocalFeatureEmbeddingProvider.prototype.embedDocuments = async (texts) => texts.map(() => new Array(768).fill(0.1));
  const response = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } };
  try {
    await Controller.replaceFile({ params: { id: String(doc._id) }, user: { id: String(ownerId) }, file: { path: uploadPath, originalname: 'replacement.txt', mimetype: 'text/plain', size: 6 } }, response);
    assert.equal(response.statusCode, 200); assert.equal(doc.docVersion, 2); assert.match(doc.text, /replacement content/);
    extraction = { status: 'Ready', text: 'reprocessed preview content', confidence: 99, pages: 1, structuredPages: [{ index: 1, title: 'Page 1', text: 'reprocessed preview content', blocks: [] }] };
    const response2 = { ...response, statusCode: 200, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } };
    await Controller.reprocessDocument({ params: { id: String(doc._id) }, user: { id: String(ownerId) } }, response2);
    assert.equal(response2.statusCode, 200); assert.equal(doc.docVersion, 3); assert.match(doc.text, /reprocessed preview content/);
  } finally {
    Document.findOne = originals.findOne; Document.updateOne = originals.updateOne; OcrService.extractText = originals.extractText; Preview.generateDocumentPreviews = originals.generate; Preview.deletePreviewAssets = originals.deletePreview;
    Chunk.deleteMany = originals.deleteMany; Chunk.bulkWrite = originals.bulkWrite; DocumentFact.deleteMany = originals.factDelete; DocumentFact.insertMany = originals.factInsert; Chunk.find = originals.find; GeminiEmbeddingProvider.prototype.embedQuery = originals.geminiEmbed; LocalFeatureEmbeddingProvider.prototype.embedQuery = originals.localEmbed; GeminiEmbeddingProvider.prototype.embedDocument = originals.geminiDocumentEmbed; LocalFeatureEmbeddingProvider.prototype.embedDocument = originals.localDocumentEmbed; GeminiEmbeddingProvider.prototype.embedDocuments = originals.geminiDocumentsEmbed; LocalFeatureEmbeddingProvider.prototype.embedDocuments = originals.localDocumentsEmbed;
    if (originals.store === undefined) delete process.env.RAG_VECTOR_STORE; else process.env.RAG_VECTOR_STORE = originals.store; resetVectorStoreProviderCache();
    setLlmProviderOverride(null);
    global.setImmediate = originals.immediate;
    try { fs.unlinkSync(uploadPath); } catch (_) {}
  }
});
