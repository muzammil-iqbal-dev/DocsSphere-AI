const test = require('node:test');
const assert = require('node:assert/strict');
const { titleMatchCoverage } = require('../src/services/assistant/retrieval');

test('generic dynamic title match handles a direct document search', () => {
  assert.equal(titleMatchCoverage('Find my Deployment & SaaS Roadmap', 'Deployment & SaaS Roadmap'), 1);
});

test('a single generic term is not enough to pass the document title gate', () => {
  assert.equal(titleMatchCoverage('roadmap', 'Deployment & SaaS Roadmap'), 0);
});

test('title matching handles Unicode words without subject-specific mappings', () => {
  assert.equal(titleMatchCoverage('میری تعلیمی دستاویز', 'تعلیمی دستاویز'), 2 / 3);
});
