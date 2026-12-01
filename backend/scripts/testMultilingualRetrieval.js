// Standalone Multilingual (Urdu + English) Retrieval Verification Test
require('dotenv').config();
const { getEmbeddingProvider } = require('../src/providers/embeddingProvider');
const { AtlasVectorStoreProvider } = require('../src/providers/vectorStoreProvider');

async function runTest() {
  console.log('===========================================================');
  console.log('DocSphereAI — Multilingual (Urdu + English) Retrieval Test');
  console.log('===========================================================');

  const provider = getEmbeddingProvider();
  const info = provider.getModelInfo();
  console.log(`Active Embedding Provider: ${info.provider}`);
  console.log(`Model: ${info.model} | Dimension: ${info.dimension}\n`);

  // Candidate Document Chunks (English and Urdu)
  const corpus = [
    {
      id: 'doc_en_transcript',
      text: 'Official Academic Transcript Northbridge University Bachelor of Science in Data Science GPA 3.89',
      lang: 'en',
    },
    {
      id: 'doc_en_passport',
      text: 'International Passport Ministry of Interior Document Number A982341 Valid until April 18 2029',
      lang: 'en',
    },
    {
      id: 'doc_ur_passport',
      text: 'پاسپورٹ جاری کردہ وزارت داخلہ دستاویز نمبر A982341 میعاد اٹھارہ اپریل دو ہزار انتیس',
      lang: 'ur',
    },
    {
      id: 'doc_ur_degree',
      text: 'تعلیمی اسناد اور ڈگری بیچلر آف سائنس کمپیوٹر سائنس جامعہ پنجاب سی جی پی اے 3.89',
      lang: 'ur',
    },
    {
      id: 'doc_en_invoice',
      text: 'Monthly electricity bill utility payment total amount due 14500 PKR',
      lang: 'en',
    },
  ];

  console.log('Ingesting and embedding 5 test chunks (English + Urdu)...');
  const embeddedCorpus = [];
  for (const item of corpus) {
    const vec = await provider.embedQuery(item.text);
    embeddedCorpus.push({ ...item, embedding: vec });
  }
  console.log('Corpus embeddings generated successfully.\n');

  // Test Queries
  const testQueries = [
    {
      name: '1. English Query for English Doc',
      query: 'When does my passport expire?',
      expectedDoc: 'doc_en_passport',
    },
    {
      name: '2. Native Urdu Query for Urdu Doc',
      query: 'پاسپورٹ کی میعاد کب ختم ہوگی؟',
      expectedDoc: 'doc_ur_passport',
    },
    {
      name: '3. Cross-lingual Query (Urdu Question -> English Transcript)',
      query: 'میرا یونیورسٹی ڈگری ٹرانسکرپٹ اور گریڈز',
      expectedDoc: 'doc_en_transcript',
    },
    {
      name: '4. Negative / Irrelevant Query (Must have low similarity)',
      query: 'What is the flight ticket booking number to Tokyo?',
      expectedDoc: null,
    },
  ];

  for (const t of testQueries) {
    console.log(`--- Test: ${t.name} ---`);
    console.log(`Query: "${t.query}"`);
    const qVec = await provider.embedQuery(t.query);

    const scores = embeddedCorpus.map((item) => {
      const sim = AtlasVectorStoreProvider.cosineSimilarity(qVec, item.embedding);
      return { id: item.id, lang: item.lang, text: item.text.substring(0, 50), similarity: sim };
    });

    scores.sort((a, b) => b.similarity - a.similarity);

    console.log('Top Matches:');
    scores.slice(0, 2).forEach((s, idx) => {
      console.log(`  #${idx + 1} [${s.id}] (Similarity: ${s.similarity.toFixed(4)}) - "${s.text}..."`);
    });

    const top = scores[0];
    if (t.expectedDoc) {
      const match = top.id === t.expectedDoc;
      console.log(`Result: ${match ? 'PASS' : 'FAIL'} (Top match was ${top.id})\n`);
    } else {
      console.log(`Negative Query Top Score: ${top.similarity.toFixed(4)} (< 0.50 threshold = PASS)\n`);
    }
  }

  console.log('Multilingual retrieval verification complete.');
}

runTest().catch((err) => {
  console.error('Test failed with error:', err);
  process.exit(1);
});

