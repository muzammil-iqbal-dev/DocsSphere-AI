#!/usr/bin/env node
/* Phase 2.4 — Classification quality: confidence distribution, misclassification, determinism, threshold behavior. */
const dns = require('dns');
dns.setDefaultResultOrder('ipv4first');
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../../.env') });
const ClassifierService = require('../../src/services/classifierService');
const { GOLDEN_DOCS } = require('./goldenDocs');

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

function pct(v) { return Number((v * 100).toFixed(1)); }

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const outputPath = args.output ? path.resolve(process.cwd(), args.output) : null;

  const rows = [];
  let stable = 0, correct = 0, belowThreshold = 0;
  for (const doc of GOLDEN_DOCS) {
    const runs = [];
    for (let i = 0; i < 3; i++) {
      runs.push(ClassifierService.ensembleAnalyze({
        text: doc.text, originalName: doc.originalName, name: doc.name,
        llmCategory: '', llmConfidence: 0, llmEvidence: [],
      }));
    }
    const first = runs[0];
    const deterministic = runs.every((r) => r.category === first.category && r.confidence === first.confidence && r.type === first.type);
    if (deterministic) stable++;
    const isCorrect = first.category === doc.expectedCategory;
    if (isCorrect) correct++;
    if (first.belowThreshold) belowThreshold++;
    rows.push({
      docName: doc.name,
      expectedCategory: doc.expectedCategory,
      predictedCategory: first.category,
      candidateCategory: first.candidateCategory,
      confidence: first.confidence,
      belowThreshold: first.belowThreshold,
      correct: isCorrect,
      deterministicAcross3Runs: deterministic,
      evidence: first.evidence,
    });
  }

  // LLM-agreement simulation: verify ensemble + threshold behavior.
  const passport = GOLDEN_DOCS[0];
  const llmAgree = ClassifierService.ensembleAnalyze({
    text: passport.text, originalName: passport.originalName, name: passport.name,
    llmCategory: 'Identity', llmConfidence: 0.9, llmEvidence: ['llm:identity'],
  });
  const llmConflict = ClassifierService.ensembleAnalyze({
    text: passport.text, originalName: passport.originalName, name: passport.name,
    llmCategory: 'Finance', llmConfidence: 0.6, llmEvidence: ['llm:finance'],
  });
  const llmOnlyLow = ClassifierService.ensembleAnalyze({
    text: 'Some ambiguous notes about miscellaneous items.', originalName: 'scan001.pdf', name: 'scan001',
    llmCategory: 'Academic', llmConfidence: 0.3, llmEvidence: ['llm:academic'],
  });

  const confidences = rows.map((r) => r.confidence).sort((a, b) => a - b);
  const summary = {
    generatedAt: new Date().toISOString(),
    docs: rows.length,
    misclassificationRatePct: pct((rows.length - correct) / rows.length),
    correctCount: correct,
    belowThresholdCount: belowThreshold,
    determinismStabilityPct: pct(stable / rows.length),
    confidenceDistribution: {
      min: confidences[0],
      p25: confidences[Math.floor(confidences.length * 0.25)],
      median: confidences[Math.floor(confidences.length * 0.5)],
      p75: confidences[Math.floor(confidences.length * 0.75)],
      max: confidences[confidences.length - 1],
    },
    thresholdChecks: {
      llmAgreement: { category: llmAgree.category, confidence: llmAgree.confidence, belowThreshold: llmAgree.belowThreshold, evidence: llmAgree.evidence },
      llmConflict: { category: llmConflict.category, confidence: llmConflict.confidence, belowThreshold: llmConflict.belowThreshold, evidence: llmConflict.evidence },
      llmOnlyLow: { category: llmOnlyLow.category, confidence: llmOnlyLow.confidence, belowThreshold: llmOnlyLow.belowThreshold, evidence: llmOnlyLow.evidence },
    },
    rows,
  };

  console.log(`Classification: docs=${rows.length} correct=${correct}/${rows.length} accuracy=${(100 - summary.misclassificationRatePct).toFixed(1)}% belowThreshold=${belowThreshold} determinism=${summary.determinismStabilityPct}% medianConf=${summary.confidenceDistribution.median}`);
  console.log(`Threshold checks: agree=${llmAgree.category}(${llmAgree.confidence}) conflict=${llmConflict.category}(${llmConflict.confidence}) lowLLM=${llmOnlyLow.category}(${llmOnlyLow.confidence})`);
  if (outputPath) {
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, JSON.stringify(summary, null, 2), 'utf8');
    console.log(`Wrote ${outputPath}`);
  }
}

main().catch((err) => { console.error('[classificationQuality]', err); process.exit(1); });
