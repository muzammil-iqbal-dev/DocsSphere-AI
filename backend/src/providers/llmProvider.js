// LLM Provider Interface & Implementations
const { GoogleGenerativeAI } = require('@google/generative-ai');
const ragConfig = require('../config/ragConfig');

class LlmProvider {
  /**
   * @param {string} prompt
   * @param {object} options
   * @returns {Promise<string>} Raw output text or JSON string
   */
  async generateText(prompt, options = {}) {
    throw new Error('generateText must be implemented by subclass');
  }

  /**
   * @param {string} prompt
   * @param {object} jsonSchema
   * @returns {Promise<object>} Parsed valid JSON object matching schema
   */
  async generateStructuredJson(prompt, jsonSchema) {
    throw new Error('generateStructuredJson must be implemented by subclass');
  }

  getModelInfo() {
    throw new Error('getModelInfo must be implemented by subclass');
  }
}

class GeminiLlmProvider extends LlmProvider {
  constructor(apiKey, modelName) {
    super();
    this.apiKey = apiKey || ragConfig.llm.apiKey;
    this.modelName = modelName || ragConfig.llm.model;

    if (this.apiKey) {
      this.genAI = new GoogleGenerativeAI(this.apiKey);
    }
  }

  getModelInfo() {
    return {
      provider: 'gemini',
      model: this.modelName,
    };
  }

  async generateText(prompt, options = {}) {
    if (!this.genAI) {
      throw new Error('Gemini API key is missing. Set GEMINI_API_KEY in backend/.env');
    }

    const model = this.genAI.getGenerativeModel({
      model: this.modelName,
      generationConfig: {
        temperature: options.temperature ?? ragConfig.llm.temperature,
        maxOutputTokens: options.maxOutputTokens ?? ragConfig.llm.maxOutputTokens,
      },
    });

    const result = await model.generateContent(prompt);
    return result.response.text();
  }

  async generateStructuredJson(prompt, jsonSchema) {
    if (!this.genAI) {
      throw new Error('Gemini API key is missing. Set GEMINI_API_KEY in backend/.env');
    }

    const model = this.genAI.getGenerativeModel({
      model: this.modelName,
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
        responseSchema: jsonSchema,
      },
    });

    const result = await model.generateContent(prompt, { timeout: 7000 });
    const text = result.response.text();
    return JSON.parse(text);
  }
}

/**
 * Local Deterministic Rule-Based LLM Fallback
 * Used in offline test mode when no cloud API key is configured.
 */
class LocalFallbackLlmProvider extends LlmProvider {
  getModelInfo() {
    return {
      provider: 'local_fallback',
      model: 'deterministic-extractor-v1',
    };
  }

  async generateText(prompt) {
    return 'DocSphereAI Local Fallback: Cloud API key not configured.';
  }

  async generateStructuredJson(prompt, jsonSchema) {
    // If prompt is for query understanding:
    if (prompt.includes('fact_lookup | locate | summarize_document')) {
      return {
        language: 'en',
        intent: 'fact_lookup',
        advice_type: 'none',
        target_entities: [],
        target_doc_types: [],
        rewritten_queries: [],
      };
    }

    // Default grounded answer fallback
    return {
      answerable: true,
      answer_text: 'Based on verified document records.',
      claims: [],
      conflicts: [],
      confidence: 'medium',
    };
  }
}

function getLlmProvider() {
  // Deterministic offline mode for reproducible diagnostics/evaluation (embeddings still use their provider).
  if (process.env.RAG_FORCE_OFFLINE_LLM === '1') {
    return new LocalFallbackLlmProvider();
  }
  if (ragConfig.llm.apiKey) {
    return new GeminiLlmProvider();
  }
  return new LocalFallbackLlmProvider();
}

module.exports = {
  LlmProvider,
  GeminiLlmProvider,
  LocalFallbackLlmProvider,
  getLlmProvider,
};

