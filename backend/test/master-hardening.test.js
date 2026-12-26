const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const OcrService = require('../src/services/ocrService');
const ChunkingService = require('../src/services/chunkingService');
const { assessChunkQuality } = require('../src/services/pageQuality');
const {
  normalizeQueryDeterministic,
  resolveTier0Lock,
} = require('../src/services/assistant/entityLock');
const {
  getCachedAnswer,
  setCachedAnswer,
} = require('../src/services/assistant/queryCache');
const bm25Index = require('../src/services/bm25Index');

test('cleanExtractedSymbols preserves code operators (<, >, <=, >=) and strips Office XML', () => {
  const input = '<w:p><w:t>WHILE (count &gt; 0 &amp;&amp; x &lt;= 10) { return a &#x27;ok&#x27;; }</w:t></w:p>';
  const out = OcrService.cleanExtractedSymbols(input);
  assert.equal(out.includes('WHILE (count > 0 && x <= 10)'), true);
  assert.equal(out.includes("'ok'"), true);
  assert.equal(/<w:p>|<w:t>|&#x27;|&gt;|&lt;/.test(out), false);

  const literalCompare = 'if (a < b) { while (count > 0) { x >= 1; } }';
  assert.equal(OcrService.cleanExtractedSymbols(literalCompare), literalCompare);
});

test('Real ActorLang DOCX extraction preserves WHILE (count > 0) and produces >0 valid chunks', async () => {
  const docxPath = path.resolve(__dirname, '../uploads/doc-1798274430726-916594258.docx');
  if (!fs.existsSync(docxPath)) return; // skip if fixture absent in CI
  const ext = await OcrService.extractText(
    docxPath,
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  );
  assert.equal(ext.status, 'Ready');
  assert.equal(ext.text.includes('WHILE (count > 0)'), true);
  assert.equal(/<table|<tr|<td|&#x27;/i.test(ext.text), false);

  const chunks = ChunkingService.createChunks(
    {
      _id: '507f1f77bcf86cd799439011',
      userId: '507f1f77bcf86cd799439012',
      name: 'ActorLang Compiler Documentation',
      type: 'Document',
      category: 'Academic',
      docVersion: 1,
      text: ext.text,
      ocrConfidence: ext.confidence,
    },
    ext.structuredPages.map((pg) => ({ pageNo: pg.index, title: pg.title, text: pg.text }))
  );
  assert.ok(chunks.length >= 10, `Expected >=10 chunks, got ${chunks.length}`);
  assert.equal(chunks.every((c) => c.pageNumber >= 1 && c.pageNo >= 1), true);
});

test('Context-aware quality gate accepts native code/EBNF/tables and rejects garbled OCR', () => {
  const ebnf = 'stmt ::= WHILE "(" expr ">" "0" ")" "{" stmt* "}" ; if (x <= 10 && y >= 2) { emit(); }';
  const nativeRes = assessChunkQuality(ebnf, { ocrConfidence: 95, sourceQuality: 'text_clean' });
  assert.equal(nativeRes.lowQuality, false);

  const garbledOcr = '~~~ @@@ ### %%% ___ === +++ *** !!! ???';
  const ocrRes = assessChunkQuality(garbledOcr, { ocrConfidence: 22, sourceQuality: 'ocr_clean' });
  assert.equal(ocrRes.lowQuality, true);
});

test('Tier-0 normalizer & entityLock resolves typos without corrupting distinct English words', () => {
  const catalog = [
    { _id: 'doc1', name: 'Ketone Bodies', originalName: 'Ketone Bodies.pdf', status: 'Ready', chunkCount: 20 },
    { _id: 'doc2', name: 'Fatty Acid Oxi 2', originalName: 'Fatty Acid Oxi 2.pdf', status: 'Ready', chunkCount: 21 },
    { _id: 'doc3', name: 'Primary Care Guide', originalName: 'Primary Care Guide.pdf', status: 'Ready', chunkCount: 5 },
    { _id: 'doc4', name: 'Zebra Quantum Ledger', originalName: 'Zebra Quantum Ledger.pdf', status: 'Failed', chunkCount: 0 },
  ];

  // Typo Roman Urdu lookup -> locks Ketone Bodies
  const lock1 = resolveTier0Lock('keton bodis wali file kidr h', [], catalog);
  assert.equal(lock1.lockedDoc?.name, 'Ketone Bodies');
  assert.equal(lock1.isLookupIntent, true);

  // Distinct word "urinary" must NEVER be corrupted to "primary"
  const norm = normalizeQueryDeterministic('Urinary level of ketone bodies kitna hota hai?', catalog);
  assert.equal(norm.correctedTokens.includes('urinary'), true);
  assert.equal(norm.correctedTokens.includes('primary'), false);

  // Arbitrary synthetic document title with typos & Failed/0 chunks still locks at Tier-0
  const lock2 = resolveTier0Lock('zebr quantm ledgr kahan hai', [], catalog);
  assert.equal(lock2.lockedDoc?.name, 'Zebra Quantum Ledger');
  assert.equal(lock2.isLookupIntent, true);

  // Follow-up pronoun + page ref resolves from history
  const lock3 = resolveTier0Lock(
    'usme page 2 pe kya likha hai',
    [{ role: 'assistant', docIds: ['doc1'], docNames: ['Ketone Bodies'] }],
    catalog
  );
  assert.equal(lock3.lockedDoc?.name, 'Ketone Bodies');
  assert.equal(lock3.pageRef, 2);
});

test('Short-TTL answer cache hits and invalidates on bm25Index.invalidate(userId)', () => {
  const uid = 'user-cache-test-1';
  const verKey = 'doc1:1:Ready:10';
  const payload = { userId: uid, type: 'documents', message: 'ok', items: [], sources: [] };
  setCachedAnswer(uid, 'Ketone Bodies wali file kahan hai?', verKey, payload);
  assert.ok(getCachedAnswer(uid, 'ketone bodies wali file kahan hai?', verKey));

  bm25Index.invalidate(uid);
  assert.equal(getCachedAnswer(uid, 'Ketone Bodies wali file kahan hai?', verKey), null);
});
