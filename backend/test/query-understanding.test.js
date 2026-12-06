const test = require('node:test');
const assert = require('node:assert/strict');
const { heuristicUnderstand } = require('../src/services/assistant/queryUnderstanding');

test('heuristic query understanding returns four Unicode-compatible variants', () => {
  for (const query of ['automata related notes', 'meri automata theory wali file', 'آٹومیٹا تھیوری کی فائل']) {
    const understanding = heuristicUnderstand(query);
    assert.equal(understanding.search_variants.length, 4);
    assert.ok(understanding.search_variants.every((variant) => typeof variant === 'string' && variant.length > 0));
  }
});

test('heuristic expansion only draws from matched document metadata', () => {
  const understanding = heuristicUnderstand('show formal language notes', [], [{
    name: 'Pattern Notes', subjectArea: 'Formal language methods',
    topics: ['symbolic patterns'], concepts: ['string recognition'],
  }]);
  assert.ok(understanding.topic_expansion.includes('symbolic patterns'));
  const unrelated = heuristicUnderstand('show marine biology notes', [], [{
    name: 'Pattern Notes', subjectArea: 'Formal language methods',
    topics: ['symbolic patterns'], concepts: ['string recognition'],
  }]);
  assert.deepEqual(unrelated.topic_expansion, []);
});
