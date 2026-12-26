// Per-page and per-chunk quality analysis shared by OCR, chunking, and diagnostics.
// Deterministic, dependency-free metrics (dictionary hit ratio uses a compact common-word list).

const COMMON_WORDS = new Set(`
a about above after again against all am an and any are as at be because been before being below between both but by
can cannot could did do does doing down during each few for from further had has have having he her here hers herself
him himself his how i if in into is it its itself just me more most my myself no nor not now of off on once only or
other ought our ours ourselves out over own same she should so some such than that the their theirs them themselves
then there these they this those through to too under until up very was we were what when where which while who whom
why with would you your yours yourself yourselves will shall may might must
the and for you are with this that have from they been were will would could should not but what when where which who
how why all any some more most other such only own same than too very can just don should now
document documents page pages date name number no num id identity passport cnic national card certificate degree
university transcript academic record research paper report statement bank account balance amount total expiry expire
expired valid until issue issued issued authority government ministry interior nadra pakistan islamabad licence license
driving holder father birth address phone email signature reference submission application form invoice receipt payment
summary skills experience education work employment project projects data science computer vision machine learning
model models neural network networks accuracy results evaluation method methods study analysis system systems design
implementation algorithm algorithms language languages formal string strings pattern patterns state states transition
transitions input symbol symbols sequence sequences finite automaton automata regular notes note chapter section
january february march april may june july august september october november december
`.trim().split(/\s+/));

const DEFAULT_THRESHOLDS = {
  minOcrConfidence: 50,
  minWordCount: 4,
  minAlphaRatio: 0.45,
  // Chemistry/biology scanned notes contain technical vocabulary and formulas; a 0.12 common-word
  // hit threshold rejected valid pages (measured on real samples), while garbage pages still fail
  // on confidence / word count / alpha ratio / symbol ratio. Lowered to 0.05 based on that data.
  minDictionaryHitRatio: 0.05,
  maxSymbolRatio: 0.45,
  minChunkChars: 40,
};

function countMatches(text, rx) {
  return (String(text || '').match(rx) || []).length;
}

function normalizeOcrText(raw) {
  let text = String(raw || '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F\uFFFD]/g, ' ')
    .replace(/[\uf000-\uf8ff]/g, '•');

  // Join hyphenated words split across a line break.
  text = text.replace(/(\p{L})-\s*\n\s*(\p{Ll})/gu, '$1$2');

  // Repair line breaks inside paragraphs: join a line that does not end in sentence
  // punctuation with a following line that starts lowercase or continues a sentence.
  const lines = text.split('\n');
  const repaired = [];
  for (let i = 0; i < lines.length; i++) {
    const cur = lines[i].replace(/[ \t]+/g, ' ').trim();
    if (!cur) {
      repaired.push('');
      continue;
    }
    const next = (lines[i + 1] || '').replace(/[ \t]+/g, ' ').trim();
    const curEndsSentence = /[.!?۔؟:;)\]"']$/.test(cur);
    const nextLooksContinuation = next && /^[a-z\u0600-\u06FF0-9,;)]/u.test(next) && !/^(?:page|chapter|section|slide)\b/i.test(next);
    if (next && !curEndsSentence && nextLooksContinuation) {
      lines[i + 1] = `${cur} ${next}`;
      continue;
    }
    repaired.push(cur);
  }

  // Strip repeated garbage symbols and collapse whitespace while keeping paragraph breaks.
  text = repaired.join('\n')
    .replace(/[^\S\n]{2,}/g, ' ')
    .replace(/[~`^|_]{3,}/g, ' ')
    .replace(/([^\p{L}\p{N}\s.,;:!?()[\]{}'"\/%+\-@#&*=\u0600-\u06FF]){4,}/gu, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text;
}

function languageFromRatio(urduRatio) {
  if (urduRatio > 0.4) return 'ur';
  if (urduRatio > 0.1) return 'mixed';
  return 'en';
}

function analyzeText(text, { ocrConfidence = 100, isOcr = false } = {}) {
  const raw = String(text || '');
  const normalized = normalizeOcrText(raw);
  const nonWhitespace = Array.from(normalized).filter((c) => !/\s/u.test(c));
  const total = nonWhitespace.length;
  const alpha = countMatches(normalized, /\p{L}/gu);
  const digits = countMatches(normalized, /\p{N}/gu);
  const urdu = countMatches(normalized, /[\u0600-\u06FF]/gu);
  const symbols = countMatches(normalized, /[^\p{L}\p{N}\s]/gu);
  const words = normalized.match(/[\p{L}\p{N}]{2,}/gu) || [];
  const latinWords = words.filter((w) => /^[A-Za-z]{2,}$/.test(w));
  const dictHits = latinWords.filter((w) => COMMON_WORDS.has(w.toLowerCase())).length;
  const dictionaryHitRatio = latinWords.length > 0 ? dictHits / latinWords.length : 0;
  const urduRatio = total > 0 ? urdu / total : 0;
  const alphaRatio = total > 0 ? alpha / total : 0;
  const symbolRatio = total > 0 ? symbols / total : 0;
  const uniqueTokens = new Set(words.map((w) => w.toLowerCase())).size;

  return {
    charCount: normalized.length,
    rawCharCount: raw.length,
    wordCount: words.length,
    uniqueWordCount: uniqueTokens,
    alphaRatio: Number(alphaRatio.toFixed(4)),
    digitRatio: total > 0 ? Number((digits / total).toFixed(4)) : 0,
    symbolRatio: Number(symbolRatio.toFixed(4)),
    urduRatio: Number(urduRatio.toFixed(4)),
    urduScriptDetected: urduRatio > 0.1,
    detectedLanguage: languageFromRatio(urduRatio),
    dictionaryHitRatio: Number(dictionaryHitRatio.toFixed(4)),
    latinWordCount: latinWords.length,
    ocrConfidence: Number(ocrConfidence) || 0,
    isOcr: !!isOcr,
    normalizedText: normalized,
  };
}

function assessPageQuality(text, opts = {}) {
  const thresholds = { ...DEFAULT_THRESHOLDS, ...(opts.thresholds || {}) };
  const metrics = analyzeText(text, opts);
  const reasons = [];

  if (!metrics.normalizedText.trim()) reasons.push('empty_text');
  if (opts.isOcr) {
    if (metrics.ocrConfidence < thresholds.minOcrConfidence) reasons.push('low_ocr_confidence');
    if (metrics.wordCount < thresholds.minWordCount) reasons.push('low_word_count');
    if (metrics.alphaRatio < thresholds.minAlphaRatio) reasons.push('low_alpha_ratio');
    if (metrics.symbolRatio > thresholds.maxSymbolRatio) reasons.push('high_symbol_garbage_ratio');
    // Dictionary check only meaningful for predominantly Latin-script pages with enough words.
    if (metrics.detectedLanguage === 'en' && metrics.latinWordCount >= 5 && metrics.dictionaryHitRatio < thresholds.minDictionaryHitRatio) {
      reasons.push('low_dictionary_hit_ratio');
    }
  }

  const lowQuality = reasons.length > 0;
  return {
    ...metrics,
    lowQuality,
    flag: lowQuality ? 'ocr_low_quality' : '',
    reasons,
    thresholds,
  };
}

function isMathOrMatrixText(text) {
  const s = String(text || '');
  if (!s) return false;
  const mathSignals = (s.match(/(?:=|=>|<=|>=|\[\s*\d|\d+\s+\d+\s+\d+|\(\s*-?\d+\s*,\s*-?\d+\s*\)|(?:mean|median|midpoint|sum|tmean|tx|ty)\s*=)/gi) || []).length;
  return mathSignals >= 2;
}

function isCodeOrStructuredText(text) {
  const s = String(text || '');
  if (!s) return false;
  if (isMathOrMatrixText(s)) return true;
  const codeSignals = (s.match(/(?:<=|>=|==|!=|::=|->|=>|[{}();]|^\s*\|.*\|\s*$|\b(?:WHILE|IF|ELSE|RETURN|FUNCTION|DEF|CLASS|STRUCT|GRAMMAR|TOKEN)\b)/gm) || []).length;
  return codeSignals >= 3;
}

function assessChunkQuality(chunkText, { ocrConfidence = 100, sourceQuality = 'text_clean' } = {}) {
  const thresholds = DEFAULT_THRESHOLDS;
  const isOcr = sourceQuality.startsWith('ocr');
  const metrics = analyzeText(chunkText, { ocrConfidence, isOcr });
  const structured = isCodeOrStructuredText(chunkText);
  const reasons = [];

  const minLen = (!isOcr || /\d/.test(metrics.normalizedText)) ? 12 : thresholds.minChunkChars;
  if (metrics.normalizedText.length < minLen) reasons.push('too_short');
  if (sourceQuality === 'ocr_low_quality') reasons.push('ocr_low_quality_source');

  // Strict OCR-garbage filtering ONLY on OCR-derived non-structured content.
  // Never reject native code/EBNF/tables/handwritten math/matrices for symbol/digit density or English dictionary ratio.
  if (isOcr && !structured) {
    if (metrics.alphaRatio < 0.35 && metrics.digitRatio < 0.25 && !metrics.urduScriptDetected) reasons.push('low_alpha_ratio');
    if (metrics.symbolRatio > 0.55) reasons.push('high_symbol_ratio');
    if (metrics.wordCount > 8 && metrics.detectedLanguage === 'en' && metrics.dictionaryHitRatio < 0.05 && metrics.digitRatio < 0.15) {
      reasons.push('garbage_text');
    }
  }
  return {
    ...metrics,
    structured,
    lowQuality: reasons.length > 0,
    reasons,
  };
}

module.exports = {
  COMMON_WORDS,
  DEFAULT_THRESHOLDS,
  isCodeOrStructuredText,
  normalizeOcrText,
  analyzeText,
  assessPageQuality,
  assessChunkQuality,
};
