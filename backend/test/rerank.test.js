const test = require('node:test');
const assert = require('node:assert/strict');
const { rerank } = require('../src/services/assistant/rerank');
const { setLlmProviderOverride } = require('../src/services/assistant/llmHelper');

function candidate() {
  const evidence = {
    _id: 'chunk-1', docId: 'doc-1', docName: 'Regular Languages Notes', chunkKind: 'content',
    textOriginal: 'Symbolic patterns describe sets of strings using concatenation and Kleene closure.',
    topics: ['formal language methods'], subjectArea: 'Formal language methods',
  };
  return {
    docId: 'doc-1', docName: 'Regular Languages Notes', category: 'Academic',
    bestChunk: evidence, bestEvidenceChunk: evidence, chunks: [evidence],
    docMetadata: { summary: 'Symbolic string patterns and operations.', concepts: ['concatenation', 'Kleene closure'], topics: ['formal language methods'], subjectArea: 'Formal language methods' },
    boostedScore: 0.5,
  };
}

test('conceptual rerank needs a reason anchored by an exact content quote', async () => {
  let prompt = '';
  setLlmProviderOverride({
    getModelInfo: () => ({ provider: 'mock', model: 'mock' }),
    generateStructuredJson: async (value) => {
      prompt = value;
      return { scores: [{ id: 'doc-1', relevance: 2, reason: 'The notes describe symbolic patterns used in language study.', evidence_quote: 'Symbolic patterns describe sets of strings' }] };
    },
  });
  try {
    const ranked = await rerank('Theory of Automata', [candidate()], ['formal language methods']);
    assert.equal(ranked.length, 1);
    assert.equal(ranked[0].rerankScore, 2);
    assert.equal(ranked[0].rerankGrounded, true);
    assert.match(prompt, /Theory of Automata/);
    assert.match(prompt, /Kleene closure/);
  } finally { setLlmProviderOverride(null); }
});

test('reranker discards a relevance reason whose quote is absent from the source chunk', async () => {
  setLlmProviderOverride({
    getModelInfo: () => ({ provider: 'mock', model: 'mock' }),
    generateStructuredJson: async () => ({ scores: [{ id: 'doc-1', relevance: 3, reason: 'Theory of Automata is stated directly.', evidence_quote: 'Theory of Automata is stated directly.' }] }),
  });
  try {
    const ranked = await rerank('Theory of Automata', [candidate()]);
    assert.deepEqual(ranked, []);
  } finally { setLlmProviderOverride(null); }
});
