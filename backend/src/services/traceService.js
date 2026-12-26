// Async-context aware pipeline tracing. Works across all stages without threading params.
const crypto = require('crypto');
const { AsyncLocalStorage } = require('async_hooks');

const traceAls = new AsyncLocalStorage();

function newTraceId() {
  return crypto.randomUUID ? crypto.randomUUID() : `trace-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function createTrace({ traceId, userId, conversationId, question }) {
  return {
    traceId: traceId || newTraceId(),
    userId: userId ? String(userId) : '',
    conversationId: conversationId ? String(conversationId) : '',
    question: String(question || ''),
    intent: '',
    route: '',
    routingSource: '',
    routeAttempts: [],
    fallbacks: [],
    stages: [],
    events: [],
    retrieval: null,
    verification: null,
    result: null,
    latencyMs: 0,
    createdAt: new Date(),
  };
}

function currentTrace() {
  return traceAls.getStore() || null;
}

function runWithTrace(trace, fn) {
  return traceAls.run(trace, fn);
}

function addStage(name, data = {}) {
  const t = currentTrace();
  if (!t) return;
  t.stages.push({ stage: name, at: new Date().toISOString(), ...data });
}

function addEvent(kind, data = {}) {
  const t = currentTrace();
  if (!t) return;
  t.events.push({ kind, at: new Date().toISOString(), ...data });
}

function setTraceField(field, value) {
  const t = currentTrace();
  if (!t) return;
  t[field] = value;
}

function addRouteAttempt(attempt) {
  const t = currentTrace();
  if (!t) return;
  t.routeAttempts.push({ at: new Date().toISOString(), ...attempt });
}

function addFallback(fallback) {
  const t = currentTrace();
  if (!t) return;
  t.fallbacks.push({ at: new Date().toISOString(), ...fallback });
}

async function persistTrace(trace) {
  if (!trace) return null;
  try {
    const PipelineTrace = require('../models/PipelineTrace');
    const doc = {
      traceId: trace.traceId,
      userId: trace.userId,
      conversationId: trace.conversationId,
      question: trace.question,
      intent: trace.intent,
      route: trace.route,
      routingSource: trace.routingSource,
      routeAttempts: trace.routeAttempts,
      fallbacks: trace.fallbacks,
      stages: trace.stages,
      events: trace.events,
      retrieval: trace.retrieval,
      verification: trace.verification,
      result: trace.result,
      latencyMs: trace.latencyMs,
      createdAt: trace.createdAt,
    };
    await PipelineTrace.updateOne({ traceId: trace.traceId }, { $set: doc }, { upsert: true });
    return trace.traceId;
  } catch (err) {
    console.warn(`[Trace] persist failed traceId=${trace.traceId} reason=${err.message}`);
    return null;
  }
}

function sanitizeTraceForOutput(trace) {
  if (!trace) return null;
  return {
    traceId: trace.traceId,
    conversationId: trace.conversationId,
    question: trace.question,
    intent: trace.intent,
    route: trace.route,
    routingSource: trace.routingSource,
    routeAttempts: trace.routeAttempts,
    fallbacks: trace.fallbacks,
    stages: trace.stages,
    events: trace.events,
    retrieval: trace.retrieval,
    verification: trace.verification,
    result: trace.result,
    latencyMs: trace.latencyMs,
    createdAt: trace.createdAt,
  };
}

module.exports = {
  traceAls,
  newTraceId,
  createTrace,
  currentTrace,
  runWithTrace,
  addStage,
  addEvent,
  setTraceField,
  addRouteAttempt,
  addFallback,
  persistTrace,
  sanitizeTraceForOutput,
};
