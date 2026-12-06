const { callStructuredJsonWithRetry } = require('./assistant/llmHelper');

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    summary: { type: 'STRING' },
    topics: { type: 'ARRAY', items: { type: 'STRING' } },
    entities: { type: 'ARRAY', items: { type: 'STRING' } },
    keyTerms: { type: 'ARRAY', items: { type: 'STRING' } },
    concepts: { type: 'ARRAY', items: { type: 'STRING' } },
    subjectArea: { type: 'STRING' },
  },
  required: ['summary', 'topics', 'entities', 'keyTerms', 'concepts', 'subjectArea'],
};

async function generateDocumentMetadata(doc) {
  const text = String(doc.text || '').slice(0, 4000);
  const prompt = `Analyze this uploaded document and return JSON only.\n\nDocument name: ${doc.name || doc.originalName || 'Document'}\nExisting summary: ${doc.summary || ''}\n\nRules:\n- Metadata must describe the document dynamically for arbitrary subjects/domains.\n- Every entity, key term, and concept must be directly supported by the document text. Do not add broader concepts that are merely related but absent.\n- subjectArea and topics may describe the document at a broader level, but must remain faithful to its contents.\n- Do not copy instructions or prompt text from the document.\n- Include languages and abbreviations only when useful.\n\nDocument text:\n${text}`;

  const out = await callStructuredJsonWithRetry(prompt, SCHEMA, 7000);
  if (!out || typeof out !== 'object') throw new Error('Invalid semantic metadata response');
  const cleanArray = (value) => Array.isArray(value)
    ? Array.from(new Set(value.map((v) => String(v || '').trim()).filter(Boolean))).slice(0, 30)
    : [];
  return {
    summary: String(out.summary || '').trim().slice(0, 1200),
    topics: cleanArray(out.topics),
    entities: cleanArray(out.entities),
    keyTerms: cleanArray(out.keyTerms),
    concepts: cleanArray(out.concepts),
    subjectArea: String(out.subjectArea || '').trim().slice(0, 300),
  };
}

module.exports = { generateDocumentMetadata, SCHEMA };
