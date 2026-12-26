// Universal Adversarial Benchmark & SLO Gate Runner
require('dotenv').config();
const mongoose = require('mongoose');
const bm25Index = require('../src/services/bm25Index');
const { runAssistant } = require('../src/services/assistant/orchestrator');

const USER_ID = process.env.BENCH_USER_ID || '6b279a628f4be45b10d7543e';

function percentile(arr, p) {
  if (!arr.length) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

async function main() {
  await mongoose.connect(process.env.MONGO_URI || process.env.MONGODB_URI);
  // Pre-warm library catalog, BM25 index, and vector store cache (mirrors running server state)
  const catalog = await bm25Index.getLibraryCatalog(USER_ID);
  await bm25Index.searchBM25('warmup', USER_ID, 1).catch(() => {});
  const { getVectorStoreProvider } = require('../src/providers/vectorStoreProvider');
  await getVectorStoreProvider().searchDense(new Array(768).fill(0.01), { userId: USER_ID, hidden: false, deleted: false }, 1).catch(() => {});
  const readyDocs = catalog.filter((d) => d.status === 'Ready' && d.chunkCount > 0);
  console.log(`Library docs: ${catalog.length} total, ${readyDocs.length} Ready with chunks`);

  // Auto-generate adversarial lookup queries from library docs + live failure probes
  const tier0Queries = [];
  for (const d of catalog.slice(0, 8)) {
    tier0Queries.push({ q: `${d.name} wali file kahan hai?`, expectedDoc: d.name, tier: 0 });
  }
  tier0Queries.push({ q: 'keton bodis wali file kidr h', expectedDoc: 'Ketone Bodies', tier: 0 });
  tier0Queries.push({ q: 'Meri information security wali assignment kahan hai jisme online clothing store ka case study tha?', expectedDoc: 'emanisassignment1', tier: 0 });
  tier0Queries.push({ q: 'Meri information security wali assignment kahan hai jisme healthcare clinic ka case study tha?', expectedDoc: 'IS assignment 1', tier: 0 });

  const tier1Queries = [
    { q: 'Urinary level of ketone bodies kitna hota hai?', expectedDoc: 'Ketone Bodies', expectedSubstr: '3mg', tier: 1 },
    { q: 'ActorLang WHILE count > 0', expectedDoc: 'ActorLang Compiler Documentation', expectedSubstr: 'WHILE', tier: 1 },
    { q: 'Alpha oxidation aur Refsum disease wale notes dikhao', expectedDoc: 'Fatty Acid Oxi 2', tier: 1, altDocs: ['Ketone Bodies'] },
    { q: 'mere kitne documents hain?', expectedType: 'metadata', tier: 0 },
    { q: 'mera blood group kya hai?', expectedType: 'not_found', tier: 1 },
  ];

  const tier0Latencies = [];
  const allLatencies = [];
  let rank1Hits = 0;
  let totalLookups = 0;
  let passedCases = 0;
  const totalCases = tier0Queries.length + tier1Queries.length;

  for (const tc of [...tier0Queries, ...tier1Queries]) {
    const t0 = Date.now();
    const res = await runAssistant({ text: tc.q, userId: USER_ID });
    const ms = Date.now() - t0;
    allLatencies.push(ms);
    if (tc.tier === 0) tier0Latencies.push(ms);

    const topDoc = res.items?.[0]?.document?.name || res.sources?.[0]?.name || '';
    let ok = true;
    if (tc.expectedDoc) {
      totalLookups++;
      const allowed = [tc.expectedDoc, ...(tc.altDocs || [])].map((s) => s.toLowerCase());
      const hit = allowed.includes(topDoc.toLowerCase());
      if (hit) rank1Hits++;
      else ok = false;
    }
    if (tc.expectedType && res.type !== tc.expectedType) ok = false;
    if (tc.expectedSubstr && !String(res.message || '').toLowerCase().includes(tc.expectedSubstr.toLowerCase())) ok = false;

    if (ok) passedCases++;
    console.log(`${ok ? 'PASS' : 'FAIL'} [T${tc.tier} ${ms}ms] "${tc.q}" -> type=${res.type} top="${topDoc}"`);
  }

  const rank1Acc = totalLookups ? (rank1Hits / totalLookups) * 100 : 100;
  const tier0P50 = percentile(tier0Latencies, 50);
  const tier0P95 = percentile(tier0Latencies, 95);
  const overallP50 = percentile(allLatencies, 50);
  const overallP95 = percentile(allLatencies, 95);
  console.log('\n=== Universal Benchmark Summary ===');
  console.log(`Pass Rate       : ${passedCases}/${totalCases} (${((passedCases / totalCases) * 100).toFixed(1)}%)`);
  console.log(`Exact Rank@1    : ${rank1Hits}/${totalLookups} (${rank1Acc.toFixed(1)}%)`);
  console.log(`Tier-0 P50/P95  : ${tier0P50} ms / ${tier0P95} ms (SLO P95 < 500 ms)`);
  console.log(`Overall P50/P95 : ${overallP50} ms / ${overallP95} ms (SLO P95 < 4000 ms)`);

  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
