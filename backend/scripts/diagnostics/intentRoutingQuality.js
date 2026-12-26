#!/usr/bin/env node
/* Phase 2.5 — Intent routing quality: route accuracy, fallback rate, collisions, deterministic rule router. */
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../../.env') });
const { ruleRoute } = require('../../src/services/assistant/queryUnderstanding');

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const key = argv[i].slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) out[key] = true;
      else { out[key] = next; i++; }
    }
  }
  return out;
}

function intentMatches(expected, actual, type) {
  if (expected === 'out_of_scope') return type === 'out_of_scope';
  if (expected === 'not_found') return type === 'not_found';
  if (expected === actual) return true;
  if ((expected === 'find_documents' || expected === 'fact_question') && (actual === 'find_documents' || actual === 'fact_question')) return true;
  return false;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const evalPath = args.eval ? path.resolve(process.cwd(), args.eval) : path.resolve(__dirname, '../../../docs/diagnostics/baseline.json');
  const outputPath = args.output ? path.resolve(process.cwd(), args.output) : null;
  const dataset = JSON.parse(fs.readFileSync(path.join(__dirname, '../../test/fixtures/golden_queries.json'), 'utf8'));
  const evaluation = JSON.parse(fs.readFileSync(evalPath, 'utf8'));
  const byId = new Map((evaluation.perQueryResults || []).map((r) => [r.id, r]));
  if (byId.size === 0 && Array.isArray(evaluation.perQueryResults)) {
    evaluation.perQueryResults.forEach((r) => byId.set(r.id, r));
  }

  const confusion = {};
  const collisions = [];
  let baselineCorrect = 0;
  let ruleHandled = 0;
  let ruleCorrect = 0;
  let hybridCorrect = 0;
  const ruleUnhandled = [];
  const flips = [];
  const historyByConv = new Map();

  for (const row of dataset) {
    const rec = byId.get(row.id) || {};
    const history = row.convGroup ? (historyByConv.get(row.convGroup) || []) : [];
    const ruled = ruleRoute(row.question, history, []);
    const expected = row.expected_intent;
    const actualIntent = rec.actual_intent || '';
    const actualType = rec.actual_type || '';
    const baseOk = intentMatches(expected, actualIntent, actualType);
    if (baseOk) baselineCorrect++;

    const key = `${expected} -> ${actualIntent || 'n/a'}`;
    confusion[key] = (confusion[key] || 0) + 1;
    if (!baseOk) collisions.push({ id: row.id, question: row.question, expected, actual: actualIntent, actualType });

    if (ruled) {
      ruleHandled++;
      const ruleOk = intentMatches(expected, ruled.intent, rec.actual_type || ruled.intent);
      if (ruleOk) ruleCorrect++;
      if (ruleOk && !baseOk) flips.push({ id: row.id, question: row.question, expected, from: actualIntent, to: ruled.intent, effect: 'improved' });
      if (!ruleOk && baseOk) flips.push({ id: row.id, question: row.question, expected, from: actualIntent, to: ruled.intent, effect: 'regressed' });
    } else {
      ruleUnhandled.push({ id: row.id, question: row.question, expected, actual: actualIntent });
    }
    const hybridIntent = ruled ? ruled.intent : actualIntent;
    const hybridType = ruled ? (ruled.intent === 'unclear' ? 'clarify' : ruled.intent === 'metadata_query' ? 'metadata' : rec.actual_type) : actualType;
    if (intentMatches(expected, hybridIntent, hybridType)) hybridCorrect++;

    // Build conversation history for follow-up resolution.
    if (row.convGroup) {
      const prev = historyByConv.get(row.convGroup) || [];
      prev.push({ role: 'user', text: row.question, resolvedQuery: rec.trace && rec.trace.intent ? row.question : row.question, docNames: rec.returned_docs || [] });
      historyByConv.set(row.convGroup, prev.slice(-4));
    }
  }

  const counters = evaluation.counters || {};
  const total = dataset.length;
  const summary = {
    generatedAt: new Date().toISOString(),
    evalFile: path.relative(path.resolve(__dirname, '../../..'), evalPath).replace(/\\/g, '/'),
    routeAccuracyPct: Number(((baselineCorrect / total) * 100).toFixed(2)),
    fallbackTriggerRate: {
      heuristicRouteCount: counters.heuristic_route_count || 0,
      heuristicRouteRatePct: Number((((counters.heuristic_route_count || 0) / total) * 100).toFixed(2)),
      geminiFallbackByStage: counters.gemini_fallback_count || {},
      routeFallbackCount: counters.route_fallback_count || 0,
      ruleFastPathCount: (counters.route_counts && counters.route_counts['rule_fast_path:find_documents']) || 0,
      ruleRouterCount: Object.entries(counters.route_counts || {}).filter(([k]) => k.startsWith('rule:')).reduce((s, [, v]) => s + v, 0),
    },
    collisions,
    confusionMatrix: confusion,
    deterministicRuleRouter: {
      handledQueries: ruleHandled,
      coveragePct: Number(((ruleHandled / total) * 100).toFixed(2)),
      accuracyOnHandledPct: ruleHandled > 0 ? Number(((ruleCorrect / ruleHandled) * 100).toFixed(2)) : null,
      hybridRouterAccuracyPct: Number(((hybridCorrect / total) * 100).toFixed(2)),
      deltaVsBaselinePctPoints: Number(((hybridCorrect / total) * 100 - (baselineCorrect / total) * 100).toFixed(2)),
      improvedFlips: flips.filter((f) => f.effect === 'improved'),
      regressedFlips: flips.filter((f) => f.effect === 'regressed'),
      unhandledQueries: ruleUnhandled,
    },
  };

  console.log(`Intent routing: baseline accuracy=${summary.routeAccuracyPct}% heuristicFallback=${summary.fallbackTriggerRate.heuristicRouteRatePct}% ruleCoverage=${summary.deterministicRuleRouter.coveragePct}% ruleAccuracy=${summary.deterministicRuleRouter.accuracyOnHandledPct}% hybridDelta=${summary.deterministicRuleRouter.deltaVsBaselinePctPoints}pp`);
  if (collisions.length) console.log(`Collisions: ${collisions.map((c) => `#${c.id} ${c.expected}->${c.actual}`).join(', ')}`);
  if (outputPath) {
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, JSON.stringify(summary, null, 2), 'utf8');
    console.log(`Wrote ${outputPath}`);
  }
}

main().catch((err) => { console.error('[intentRoutingQuality]', err); process.exit(1); });
