const test = require('node:test');
const assert = require('node:assert/strict');
const {
  resolveTier0Lock,
  extractQueryQualifiers,
  normalizeQueryDeterministic,
} = require('../src/services/assistant/entityLock');

/**
 * General adversarial disambiguation test suite.
 * Uses synthetic same-title / different-topic pairs to verify universal behavior
 * without relying on any specific document names or domain strings.
 */
function buildSyntheticCatalogPairs() {
  return [
    {
      _id: 'syn-a1',
      name: 'Lab Report 1',
      originalName: 'Lab_Report_1_Alpha.pdf',
      status: 'Ready',
      chunkCount: 12,
      summary: 'Electrocardiogram telemetry and arrhythmia screening for cardiac patients.',
      topics: ['cardiology', 'electrocardiogram', 'telemetry'],
      entities: ['HeartCenter'],
    },
    {
      _id: 'syn-a2',
      name: 'Lab Report 1',
      originalName: 'Lab_Report_1_Beta.pdf',
      status: 'Ready',
      chunkCount: 14,
      summary: 'Agricultural soil acidity, nitrogen mineralization, and crop irrigation study.',
      topics: ['agronomy', 'soil', 'irrigation'],
      entities: ['AgroLab'],
    },
    {
      _id: 'syn-b1',
      name: 'Project Proposal 2',
      originalName: 'Project_Proposal_2_Solar.pdf',
      status: 'Ready',
      chunkCount: 10,
      summary: 'Photovoltaic microgrid inverter sizing and battery storage architecture.',
      topics: ['solar', 'microgrid', 'battery'],
      entities: ['SunGrid'],
    },
    {
      _id: 'syn-b2',
      name: 'projectproposal2',
      originalName: 'projectproposal2.pdf',
      status: 'Ready',
      chunkCount: 15,
      summary: 'Autonomous warehouse robotics fleet scheduling and pallet routing system.',
      topics: ['robotics', 'warehouse', 'pallet'],
      entities: ['RoboFlow'],
    },
  ];
}

test('Universal disambiguation separates generic structural tokens from discriminating qualifiers', () => {
  const catalog = buildSyntheticCatalogPairs();
  const norm = normalizeQueryDeterministic('show my lab report 1 about soil irrigation', catalog);
  const qualifiers = extractQueryQualifiers(norm, ['lab', 'report', '1']);
  assert.deepEqual(qualifiers.sort(), ['irrigation', 'soil']);
});

test('Same-title different-topic pair 1: qualifier A selects doc A, qualifier B selects doc B (no cross-contamination)', () => {
  const catalog = buildSyntheticCatalogPairs();

  const resA = resolveTier0Lock('meri lab report 1 wali file kahan hai jisme cardiac telemetry tha?', [], catalog);
  assert.equal(resA.lockedDoc?._id, 'syn-a1');
  assert.equal(resA.isLookupIntent, true);

  const resB = resolveTier0Lock('meri lab report 1 wali file kahan hai jisme soil irrigation tha?', [], catalog);
  assert.equal(resB.lockedDoc?._id, 'syn-a2');
  assert.equal(resB.isLookupIntent, true);
});

test('Same-title different-topic pair 2 (including glued filename): qualifier selects exact matching doc', () => {
  const catalog = buildSyntheticCatalogPairs();

  const resSolar = resolveTier0Lock('where is my project proposal 2 about battery microgrid?', [], catalog);
  assert.equal(resSolar.lockedDoc?._id, 'syn-b1');

  const resRobotics = resolveTier0Lock('where is my project proposal 2 about warehouse robotics?', [], catalog);
  assert.equal(resRobotics.lockedDoc?._id, 'syn-b2');
});

test('Query with generic title and NO qualifiers returns disambiguated candidates instead of blind single lock', () => {
  const catalog = buildSyntheticCatalogPairs();
  const resNoQual = resolveTier0Lock('meri lab report 1 wali file kahan hai?', [], catalog);
  assert.equal(resNoQual.lockedDoc, null);
  assert.ok(Array.isArray(resNoQual.disambiguateCandidates));
  assert.equal(resNoQual.disambiguateCandidates.length, 2);
  const ids = resNoQual.disambiguateCandidates.map((d) => d._id).sort();
  assert.deepEqual(ids, ['syn-a1', 'syn-a2']);
});

test('Contradicting qualifier rejects Tier-0 lock rather than returning wrong-topic doc', () => {
  const catalog = buildSyntheticCatalogPairs();
  const resUnknown = resolveTier0Lock('meri lab report 1 wali file kahan hai jisme marine volcano tha?', [], catalog);
  assert.equal(resUnknown.lockedDoc, null);
  assert.equal(resUnknown.qualifierRejected, true);
});
