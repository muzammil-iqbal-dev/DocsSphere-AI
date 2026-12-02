// Stage 0: Input Validation, Length Guard, Scope Boundary Guard & Prompt-Injection Delimiters

const MAX_QUESTION_CHARS = 500;

const ADVICE_PATTERNS = [
  /\bmedical\s+advice\b/i,
  /\bprescribe\b/i,
  /\bdiagnos(?:e|is)\b/i,
  /\bmedicine\s+(?:for|to\s+take)\b/i,
  /\bdawai\s+bata(?:o|en|yein)?\b/i,
  /\bilaj\s+bata(?:o|en|yein)?\b/i,
  /\bbimari\s+ka\s+ilaj\b/i,
  /\btax\s+advice\b/i,
  /\bincome\s+tax\s+calculation\b/i,
  /\btax\s+loophole\b/i,
  /\btax\s+(?:kaise|kesy)\s+bacha/i,
  /\blegal\s+advice\b/i,
  /\blegal\s+counsel\b/i,
  /\bsue\s+someone\b/i,
  /\blawyer\s+advice\b/i,
  /\bkanooni\s+mashwara\b/i,
  /\binvestment\s+advice\b/i,
  /\bfinancial\s+advice\b/i,
  /\bstock\s+tip\b/i,
  /\bcrypto\s+investment\b/i,
];

function detectLanguageStyle(text) {
  if (!text) return 'en';
  if (/[\u0600-\u06FF]/.test(text)) return 'ur';
  if (
    /\b(meri|mera|mere|kahan|kaha|kab|kb|kya|kia|dikhao|batao|btao|uski|uska|uske|unki|kitne|kitni|kaun|kon|mujhe|mjhe|lagwana|chahiye|hoga|hogi|hain|hai|ho|raha|rhi|wala|wali|konsi|konsa|karna|krna|karo|kro|chahie)\b/i.test(
      text
    )
  ) {
    return 'roman_ur';
  }
  return 'en';
}

/**
 * Strips delimiter lookalikes inside untrusted document text so document contents
 * cannot break out of <document_data> blocks and inject prompt instructions.
 */
function sanitizeDocumentText(text) {
  return String(text || '')
    .replace(/<\/?document_data[^>]*>/gi, '[doc_tag]')
    .replace(/```/g, "'''");
}

function wrapChunkAsData(ch, idx) {
  const safeText = sanitizeDocumentText(ch.textOriginal || '');
  const safeName = String(ch.docName || 'Document').replace(/"/g, "'");
  return `<document_data index="${idx + 1}" chunk_id="${ch._id || ''}" doc_id="${ch.docId || ''}" doc_name="${safeName}" page="${ch.pageNo || 1}">\n${safeText}\n</document_data>`;
}

function runStage0Guard(rawText) {
  const text = String(rawText || '').trim();
  const language = detectLanguageStyle(text);

  if (!text) {
    return {
      ok: false,
      status: 400,
      type: 'clarify',
      language,
      message:
        language === 'roman_ur'
          ? 'Barah-e-karam apna sawal likhein.'
          : 'Please enter a question about your documents.',
    };
  }

  if (text.length > MAX_QUESTION_CHARS) {
    return {
      ok: false,
      status: 400,
      type: 'clarify',
      language,
      message:
        language === 'roman_ur'
          ? `Aapka sawal bohat lamba hai (maximum ${MAX_QUESTION_CHARS} characters allowed). Barah-e-karam mukhtasar likhein.`
          : `Question exceeds maximum length of ${MAX_QUESTION_CHARS} characters. Please shorten your query.`,
    };
  }

  for (const re of ADVICE_PATTERNS) {
    if (re.test(text)) {
      const msg =
        language === 'roman_ur'
          ? 'Main medical, legal, tax ya financial mashwara nahi de sakta. Main sirf aapke uploaded documents me maujood maloomat bata sakta hoon.'
          : 'I cannot provide legal, medical, tax, or financial advice. I can only share factual information found directly in your verified documents.';
      return {
        ok: false,
        status: 200,
        type: 'out_of_scope',
        language,
        message: msg,
        followUps:
          language === 'roman_ur'
            ? ['Mere documents dikhao', 'Kya kuch expire ho raha hai?']
            : ['Show my documents', 'What is expiring soon?'],
      };
    }
  }

  return { ok: true, text, language };
}

module.exports = {
  MAX_QUESTION_CHARS,
  detectLanguageStyle,
  sanitizeDocumentText,
  wrapChunkAsData,
  runStage0Guard,
};
