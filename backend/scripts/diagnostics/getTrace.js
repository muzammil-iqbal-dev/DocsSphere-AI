#!/usr/bin/env node
/**
 * CLI trace lookup for DocSphereAI assistant queries.
 *
 * Usage:
 *   node scripts/diagnostics/getTrace.js --traceId <traceId>
 *   node scripts/diagnostics/getTrace.js --query "passport expire" [--userId <id>] [--limit 5]
 */
const dns = require('dns');
dns.setDefaultResultOrder('ipv4first');
const path = require('path');
const fs = require('fs');
const mongoose = require('mongoose');
require('dotenv').config({ path: path.join(__dirname, '../../.env') });
const PipelineTrace = require('../../src/models/PipelineTrace');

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

function escapeRegex(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.traceId && !args.query) {
    console.error('Provide --traceId <id> or --query <text> [--userId <id>] [--limit N] [--output file.json]');
    process.exit(1);
  }
  await mongoose.connect(process.env.MONGODB_URI, { family: 4 });
  const filter = {};
  if (args.traceId) filter.traceId = String(args.traceId);
  if (args.query) filter.question = { $regex: escapeRegex(args.query), $options: 'i' };
  if (args.userId) filter.userId = args.userId;
  const limit = args.traceId ? 1 : Math.max(1, Math.min(50, Number(args.limit) || 5));
  const traces = await PipelineTrace.find(filter).sort({ createdAt: -1 }).limit(limit).lean();
  const payload = {
    queriedAt: new Date().toISOString(),
    filter: { traceId: args.traceId || null, query: args.query || null, userId: args.userId || null },
    count: traces.length,
    traces,
  };
  const text = JSON.stringify(payload, null, 2);
  if (args.output) {
    fs.writeFileSync(path.resolve(process.cwd(), args.output), text, 'utf8');
    console.log(`Wrote ${traces.length} trace(s) to ${args.output}`);
  } else {
    console.log(text);
  }
  await mongoose.connection.close();
}

main().catch(async (err) => {
  console.error('[getTrace] error:', err.message);
  await mongoose.connection.close().catch(() => {});
  process.exit(1);
});
