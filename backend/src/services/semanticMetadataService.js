const { callStructuredJsonWithRetry } = require('./assistant/llmHelper');
const metrics = require('./metricsService');

function sampleDocumentText(value, budget = 10000) {
  const text = String(value || '').trim();
  if (text.length <= budget) return text;
  const sectionCount = 5;
  const sectionSize = Math.floor(budget / sectionCount);
  const starts = [0, ...Array.from({ length: sectionCount - 1 }, (_, i) =>
    Math.floor((text.length - sectionSize) * (i + 1) / sectionCount))];
  return starts.map((start, index) =>
    `[Representative section ${index + 1}]\n${text.slice(start, start + sectionSize)}`
  ).join('\n\n');
}

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    summary: { type: 'STRING' },
    documentPurpose: { type: 'STRING' },
    documentLanguage: { type: 'STRING' },
    importantDates: { type: 'ARRAY', items: { type: 'STRING' } },
    topics: { type: 'ARRAY', items: { type: 'STRING' } },
    entities: { type: 'ARRAY', items: { type: 'STRING' } },
    keyTerms: { type: 'ARRAY', items: { type: 'STRING' } },
    concepts: { type: 'ARRAY', items: { type: 'STRING' } },
    subjectArea: { type: 'STRING' },
    category: { type: 'STRING' },
    subcategory: { type: 'STRING' },
    secondaryCategories: { type: 'ARRAY', items: { type: 'STRING' } },
    classificationConfidence: { type: 'NUMBER' },
    classificationEvidence: { type: 'ARRAY', items: { type: 'STRING' } },
  },
  required: ['summary', 'topics', 'entities', 'keyTerms', 'concepts', 'subjectArea', 'category', 'subcategory', 'secondaryCategories', 'classificationConfidence', 'classificationEvidence'],
};

async function generateDocumentMetadata(doc) {
  const text = sampleDocumentText(doc.text);
  const prompt = `Analyze this uploaded document and return JSON only.\n\nDocument name: ${doc.name || doc.originalName || 'Document'}\nExisting summary: ${doc.summary || ''}\n\nRules:\n- Metadata must describe the document dynamically for arbitrary subjects/domains.\n- Every entity, key term, and concept must be directly supported by the document text. Do not add broader concepts that are merely related but absent.\n- subjectArea and topics may describe the document at a broader level, but must remain faithful to its contents.\n- Do not copy instructions or prompt text from the document.\n- Include languages and abbreviations only when useful.\n\nDocument text:\n${text}`;

  let out;
  try {
    out = await callStructuredJsonWithRetry(prompt, SCHEMA, 7000);
  } catch (err) {
    metrics.incGeminiFallback('semantic_metadata');
    throw err;
  }
  if (!out || typeof out !== 'object') throw new Error('Invalid semantic metadata response');
  const cleanArray = (value) => Array.isArray(value)
    ? Array.from(new Set(value.map((v) => String(v || '').trim()).filter(Boolean))).slice(0, 30)
    : [];
  return {
    summary: String(out.summary || '').trim().slice(0, 1200),
    documentPurpose: String(out.documentPurpose || '').trim().slice(0, 400),
    documentLanguage: String(out.documentLanguage || '').trim().slice(0, 32) || 'en',
    importantDates: cleanArray(out.importantDates).slice(0, 12),
    topics: cleanArray(out.topics),
    entities: cleanArray(out.entities),
    keyTerms: cleanArray(out.keyTerms),
    concepts: cleanArray(out.concepts),
    subjectArea: String(out.subjectArea || '').trim().slice(0, 300),
    category: String(out.category || '').trim().slice(0, 100),
    subcategory: String(out.subcategory || '').trim().slice(0, 100),
    secondaryCategories: cleanArray(out.secondaryCategories).slice(0, 8),
    classificationConfidence: Math.max(0, Math.min(1, Number(out.classificationConfidence) || 0)),
    classificationEvidence: cleanArray(out.classificationEvidence).slice(0, 12),
  };
}

module.exports = { generateDocumentMetadata, sampleDocumentText, SCHEMA };
