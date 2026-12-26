#!/usr/bin/env node
/* Phase 2.7 — Verification quality diagnostics: false reject / false accept on labeled claims. */
const dns = require('dns');
dns.setDefaultResultOrder('ipv4first');
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../../.env') });
const VerificationService = require('../../src/services/verificationService');
const metrics = require('../../src/services/metricsService');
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

function makeChunk(doc, idx) {
  return {
    _id: `chunk-${idx}`,
    userId: 'diag-user',
    docId: `doc-${idx}`,
    docName: doc.name,
    hidden: false,
    deleted: false,
    chunkKind: 'content',
    pageNo: 1,
    textOriginal: doc.text,
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const outputPath = args.output ? path.resolve(process.cwd(), args.output) : null;
  const uid = 'diag-user';
  const cases = [];

  // Grounded cases: statement derived strictly from a verbatim quote.
  // Ungrounded cases: same quote but altered date/number in statement.
  // Bad-quote cases: quote is not a verbatim substring.
  GOLDEN_DOCS.forEach((doc, idx) => {
    const chunk = makeChunk(doc, idx);
    const sentence = doc.text.split(/(?<=[.!?])\s+/)[0];
    const quote = sentence.length > 8 ? sentence : doc.text;
    cases.push({ id: `grounded-${idx}`, label: 'grounded', chunk, chunkId: chunk._id, claim: { statement: quote, chunk_id: chunk._id, doc_id: chunk.docId, page: 1, quote } });

    const altered = quote.replace(/(\d{4}|\d{5,}|\d+(?:\.\d+)?)/, (m) => String(Number(m) + 1));
    if (altered !== quote) {
      cases.push({ id: `ungrounded-number-${idx}`, label: 'ungrounded_number', chunk, chunkId: chunk._id, claim: { statement: altered, chunk_id: chunk._id, doc_id: chunk.docId, page: 1, quote } });
    } else {
      const withDate = `${quote} 1999`;
      cases.push({ id: `ungrounded-token-${idx}`, label: 'ungrounded_token', chunk, chunkId: chunk._id, claim: { statement: withDate, chunk_id: chunk._id, doc_id: chunk.docId, page: 1, quote } });
    }

    const badQuote = quote.split(/\s+/).slice(0, -1).join(' ') + ' TAMPERED';
    cases.push({ id: `bad-quote-${idx}`, label: 'bad_quote', chunk, chunkId: chunk._id, claim: { statement: badQuote, chunk_id: chunk._id, doc_id: chunk.docId, page: 1, quote: badQuote } });
  });

  metrics.reset();
  const results = [];
  for (const c of cases) {
    const verification = await VerificationService.verifyGroundedAnswer(
      { answerable: true, answer_text: c.claim.statement, claims: [c.claim] },
      uid,
      [c.chunk]
    );
    results.push({ id: c.id, label: c.label, verified: verification.verified, reasons: verification.reasons || [], violations: verification.violations || [] });
  }

  const grounded = results.filter((r) => r.label === 'grounded');
  const ungrounded = results.filter((r) => r.label !== 'grounded');
  const falseRejects = grounded.filter((r) => !r.verified);
  const falseAccepts = ungrounded.filter((r) => r.verified);
  const rejects = results.filter((r) => !r.verified && r.label !== 'grounded');
  const reasonDistribution = {};
  for (const r of results) for (const reason of r.reasons) reasonDistribution[reason] = (reasonDistribution[reason] || 0) + 1;

  const snapshot = metrics.snapshot();
  const summary = {
    generatedAt: new Date().toISOString(),
    caseCounts: { grounded: grounded.length, ungrounded: ungrounded.length, total: results.length },
    rejectRatePct: Number(((results.filter((r) => !r.verified).length / Math.max(1, results.length)) * 100).toFixed(2)),
    falseRejectCount: falseRejects.length,
    falseRejectRatePct: Number(((falseRejects.length / Math.max(1, grounded.length)) * 100).toFixed(2)),
    falseAcceptCount: falseAccepts.length,
    falseAcceptRatePct: Number(((falseAccepts.length / Math.max(1, ungrounded.length)) * 100).toFixed(2)),
    expectedRejectCount: ungrounded.length,
    actualRejectOnUngrounded: rejects.length,
    reasonDistribution: snapshot.verifier_reject_count,
    reasonCodesSeen: reasonDistribution,
    results,
  };

  console.log(`Verification quality: grounded=${grounded.length} ungrounded=${ungrounded.length} falseReject=${falseRejects.length} (${summary.falseRejectRatePct}%) falseAccept=${falseAccepts.length} (${summary.falseAcceptRatePct}%) rejectReasons=${JSON.stringify(snapshot.verifier_reject_count)}`);
  if (outputPath) {
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, JSON.stringify(summary, null, 2), 'utf8');
    console.log(`Wrote ${outputPath}`);
  }
}

main().catch((err) => { console.error('[verificationQuality]', err); process.exit(1); });
