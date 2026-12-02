// Resilient LLM execution helper (6s timeout + 1 retry + optional mock override for tests)
const { getLlmProvider } = require('../../providers/llmProvider');

let _overrideLlmProvider = null;

function setLlmProviderOverride(provider) {
  _overrideLlmProvider = provider || null;
}

function resolveLlmProvider() {
  return _overrideLlmProvider || getLlmProvider();
}

function isRealLlmAvailable() {
  const provider = resolveLlmProvider();
  return provider && provider.getModelInfo().provider !== 'local_fallback';
}

async function withTimeout(promise, ms = 6000, label = 'LLM call') {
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

async function callStructuredJsonWithRetry(prompt, schema, timeoutMs = 6000) {
  const provider = resolveLlmProvider();
  if (!provider || provider.getModelInfo().provider === 'local_fallback') {
    throw new Error('LLM offline (local_fallback)');
  }

  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await withTimeout(
        provider.generateStructuredJson(prompt, schema),
        timeoutMs,
        'LLM structured JSON'
      );
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

module.exports = {
  setLlmProviderOverride,
  resolveLlmProvider,
  isRealLlmAvailable,
  withTimeout,
  callStructuredJsonWithRetry,
};
