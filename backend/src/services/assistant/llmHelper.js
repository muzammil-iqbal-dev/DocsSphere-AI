// Resilient LLM execution helper (6s timeout + 1 retry + optional mock override for tests)
const { getLlmProvider } = require('../../providers/llmProvider');

let _overrideLlmProvider = null;
let _circuitOpenUntil = 0;
let _consecutiveFailures = 0;

function setLlmProviderOverride(provider) {
  _overrideLlmProvider = provider || null;
  _circuitOpenUntil = 0;
  _consecutiveFailures = 0;
}

function resolveLlmProvider() {
  return _overrideLlmProvider || getLlmProvider();
}

function isRealLlmAvailable() {
  const provider = resolveLlmProvider();
  return provider && provider.getModelInfo().provider !== 'local_fallback' && Date.now() >= _circuitOpenUntil;
}

async function withTimeout(promise, ms = 2500, label = 'LLM call') {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function callStructuredJsonWithRetry(prompt, schema, timeoutMs = 2500) {
  const provider = resolveLlmProvider();
  if (!provider || provider.getModelInfo().provider === 'local_fallback') {
    throw new Error('LLM offline (local_fallback)');
  }
  if (Date.now() < _circuitOpenUntil) {
    throw new Error('LLM circuit breaker open (quota/timeout)');
  }

  try {
    const out = await withTimeout(
      provider.generateStructuredJson(prompt, schema),
      timeoutMs,
      'LLM structured JSON'
    );
    _consecutiveFailures = 0;
    return out;
  } catch (err) {
    const msg = String(err?.message || '');
    const is429 = err?.status === 429 || /\b429\b|quota|resource_exhausted/i.test(msg);
    if (is429) {
      // Never storm 429 with serial retries; open circuit for 60s and degrade immediately
      _circuitOpenUntil = Date.now() + 60000;
      throw err;
    }
    _consecutiveFailures++;
    if (_consecutiveFailures >= 3) {
      _circuitOpenUntil = Date.now() + 30000;
    }
    throw err;
  }
}

module.exports = {
  setLlmProviderOverride,
  resolveLlmProvider,
  isRealLlmAvailable,
  withTimeout,
  callStructuredJsonWithRetry,
};
