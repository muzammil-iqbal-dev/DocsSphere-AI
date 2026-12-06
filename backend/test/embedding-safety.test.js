const test = require('node:test');
const assert = require('node:assert/strict');
const { GeminiEmbeddingProvider } = require('../src/providers/embeddingProvider');

test('embedding retries stay on the primary model and never switch vector spaces', async () => {
  const provider = new GeminiEmbeddingProvider('test-key', 'primary-embedding-001', 'fallback-model', 2);
  const models = [];
  provider.genAI = {
    getGenerativeModel: ({ model }) => {
      models.push(model);
      return { embedContent: async () => { throw new Error('temporary failure'); } };
    },
  };
  await assert.rejects(provider.embedDocument('content'), /temporary failure/);
  assert.deepEqual(models, ['primary-embedding-001', 'primary-embedding-001', 'primary-embedding-001']);
  assert.equal(provider.getModelInfo().model, 'primary-embedding-001');
});

test('task types are used only for embedding-001 model names', async () => {
  for (const [model, expectsTaskType] of [['gemini-embedding-001', true], ['gemini-embedding-2', false]]) {
    const provider = new GeminiEmbeddingProvider('test-key', model, 'unused-fallback', 2);
    let payload;
    provider.genAI = { getGenerativeModel: () => ({ embedContent: async (value) => { payload = value; return { embedding: { values: [0.2, 0.3] } }; } }) };
    await provider.embedQuery('query');
    assert.equal(Object.hasOwn(payload, 'taskType'), expectsTaskType);
  }
});
