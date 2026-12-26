#!/usr/bin/env node
/* Offline check that heuristic query understanding always emits an ASCII English variant. */
const fs = require('fs');
const path = require('path');
const { heuristicUnderstand } = require('../../src/services/assistant/queryUnderstanding');

const queries = JSON.parse(fs.readFileSync(path.join(__dirname, '../../test/fixtures/golden_queries.json'), 'utf8'));
const rows = queries.map((q) => {
  const u = heuristicUnderstand(q.question, [], []);
  const english = (u.search_variants || []).filter((v) => /[A-Za-z]{2,}/.test(v) && !/[\u0600-\u06FF]/.test(v));
  return { id: q.id, question: q.question, category: q.category, intent: u.intent, englishVariantPresent: english.length > 0, englishVariants: english.slice(0, 2) };
});
const summary = {
  generatedAt: new Date().toISOString(),
  queriesChecked: rows.length,
  englishVariantPresentCount: rows.filter((r) => r.englishVariantPresent).length,
  englishVariantPresentPct: Number(((rows.filter((r) => r.englishVariantPresent).length / rows.length) * 100).toFixed(2)),
  urduOrRomanQueriesChecked: rows.filter((r) => ['urdu', 'roman_ur', 'roman_urdu'].includes(r.category)).length,
  urduOrRomanWithEnglishVariantPct: Number(((rows.filter((r) => ['urdu', 'roman_ur', 'roman_urdu'].includes(r.category) && r.englishVariantPresent).length / Math.max(1, rows.filter((r) => ['urdu', 'roman_ur', 'roman_urdu'].includes(r.category)).length)) * 100).toFixed(2)),
  missingRows: rows.filter((r) => !r.englishVariantPresent),
  rows,
};
const outputPath = path.resolve(__dirname, '../../../docs/diagnostics/english_variant_check.json');
fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, JSON.stringify(summary, null, 2), 'utf8');
console.log(`English variant present: ${summary.englishVariantPresentCount}/${summary.queriesChecked} (${summary.englishVariantPresentPct}%), Urdu/Roman: ${summary.urduOrRomanWithEnglishVariantPct}%`);
