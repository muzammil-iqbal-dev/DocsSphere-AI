// Document Classifier & Metadata Extractor (UC06)
const ragConfig = require('../config/ragConfig');

const VALID_CATEGORIES = new Set([
  'Academic', 'Research', 'Identity', 'Finance', 'Legal', 'Licence', 'Career', 'Presentations', 'Other', 'uncategorized',
]);

const CATEGORY_KEYWORDS = {
  Academic: /\b(university|college|institute|degree|transcript|semester|course|lecture|notes?|assignment|lab|thesis|bscs?|gpa|finite-state|automata|formal language|state machine|recognizer)\b/gi,
  Research: /\b(research|ieee|paper|journal|abstract|quantization|methodology|evaluation|authors?)\b/gi,
  Identity: /\b(passport|cnic|national identity|identity card|nadra|date of birth|holder|father name)\b/gi,
  Finance: /\b(bank|statement|balance|account|invoice|receipt|payment|salary|tax|pkr|amount)\b/gi,
  Licence: /\b(driving licen[cs]e|traffic police|ltv)\b/gi,
  Career: /\b(curriculum vitae|resume|skills|experience|employment|intern|career)\b/gi,
  Presentations: /\b(slide deck|presentation|slides|pptx)\b/gi,
  Legal: /\b(contract|agreement|lease|tenancy)\b/gi,
};

function filenameCategory(originalName, name = '') {
  const f = `${originalName || ''} ${name || ''}`.toLowerCase();
  if (/(^|[^a-z])(cv|resume)([^a-z]|$)/.test(f)) return 'Career';
  if (/passport|pasport|پاسپورٹ/.test(f)) return 'Identity';
  if (/cnic|nic|identity|shanakhti|شناختی/.test(f)) return 'Identity';
  if (/bank|statement|invoice|bill|receipt/.test(f)) return 'Finance';
  if (/licen[cs]e|driving/.test(f)) return 'Licence';
  if (/research|paper|thesis|journal/.test(f)) return 'Research';
  if (/slide|deck|presentation|ppt/.test(f)) return 'Presentations';
  if (/degree|diploma|transcript|academic|notes/.test(f)) return 'Academic';
  if (/contract|agreement|lease/.test(f)) return 'Legal';
  return '';
}

class ClassifierService {
  /**
   * Sorts and extracts metadata from document text
   * @param {string} text Extracted document text
   * @param {string} originalName Original filename
   * @returns {{category: string, type: string, author: string, expiry: Date|null, summary: string, suggestedName: string}}
   */
  static analyze(text, originalName = '') {
    const lower = (text || '').toLowerCase();
    const nameLower = (originalName || '').toLowerCase();

    let category = 'Other';
    let type = 'Document';
    let author = 'Unknown';
    let expiry = null;

    // Context-aware academic detection. Scores multiple study signals instead of
    // relying on a single keyword such as "database" or "task".
    const academicSignals = [
      ['lab', /\b(lab|laboratory|practical)\b/i],
      ['assignment', /\b(assignment|coursework|homework|project work)\b/i],
      ['academic', /\b(university|college|institute|student|semester|bscs|bsse|bachelor|course)\b/i],
      ['subject', /\b(database systems|data structures|computer science|operating systems|algorithms|software engineering)\b/i],
      ['task', /\b(task\s+[0-9]+|task|question|explain|working|submission)\b/i],
    ];
    const academicScore = academicSignals.reduce(
      (score, [_label, pattern]) => score + (pattern.test(lower) ? 1 : 0),
      0,
    );

    // Presentation format remains a stronger format signal than academic vocabulary.
    if (/\.(pptx?|odp)$/i.test(originalName)) {
      category = 'Presentations';
      type = 'Slide Deck';
      author = 'Presenter';
    } else if (academicScore >= 2) {
      category = 'Academic';
      if (/\b(lab|laboratory|practical)\b/i.test(lower)) {
        type = 'Academic Lab / Assignment';
      } else if (/\b(assignment|coursework|homework)\b/i.test(lower)) {
        type = 'Academic Assignment';
      } else if (/\b(thesis|research|dissertation)\b/i.test(lower)) {
        type = 'Academic Research';
      } else {
        type = 'Academic Document';
      }
      author = this._extractAuthority(text, ['university', 'college', 'institute', 'academy', 'department']) || 'Academic Institution';
    } else if (
      lower.includes('transcript') ||
      lower.includes('degree') ||
      lower.includes('university') ||
      lower.includes('student') ||
      lower.includes('grade') ||
      lower.includes('gpa')
    ) {
      category = 'Academic';
      type = lower.includes('transcript')
        ? 'University Transcript'
        : /\b(degree certificate|certificate of degree)\b/i.test(text)
          ? 'Degree Certificate'
          : 'Academic Document';
      author = this._extractAuthority(text, ['university', 'college', 'institute', 'academy']) || 'Academic Institution';
    } else if (
      lower.includes('national identity') ||
      lower.includes('identity card') ||
      lower.includes('cnic') ||
      /\b\d{5}-\d{7}-\d\b/.test(lower)
    ) {
      category = 'Identity';
      type = 'National Identity Card (CNIC)';
      author =
        this._extractAuthority(text, ['nadra', 'islamic republic of pakistan', 'republic', 'government', 'authority']) ||
        'NADRA / Government of Pakistan';
    } else if (
      lower.includes('passport') ||
      lower.includes('citizen') ||
      lower.includes('nationality')
    ) {
      category = 'Identity';
      type = lower.includes('passport') ? 'Passport' : 'Identity Document';
      author =
        this._extractAuthority(text, ['immigration', 'republic', 'government', 'authority', 'department']) ||
        'Government Authority';
    } else if (
      lower.includes('driving licence') ||
      lower.includes('driving license') ||
      lower.includes('driver license')
    ) {
      category = 'Licence';
      type = 'Driving Licence';
      author = 'Transport Authority';
    } else if (
      lower.includes('invoice') ||
      lower.includes('receipt') ||
      lower.includes('billing') ||
      lower.includes('payment') ||
      lower.includes('tax') ||
      lower.includes('total: $')
    ) {
      category = 'Finance';
      type = lower.includes('invoice') ? 'Tax Invoice' : 'Utility Bill';
      author = this._extractAuthority(text, ['ltd', 'inc', 'corp', 'supply', 'utilities', 'services', 'bank']) || 'Billing Authority';
    } else if (
      lower.includes('contract') ||
      lower.includes('agreement') ||
      lower.includes('lease') ||
      lower.includes('tenancy')
    ) {
      category = 'Legal';
      type = 'Legal Agreement';
      author = this._extractAuthority(text, ['group', 'property', 'partners', 'associates', 'legal']) || 'Issuing Authority';
    } else if (
      lower.includes('research') ||
      lower.includes('abstract') ||
      lower.includes('ieee') ||
      lower.includes('journal') ||
      lower.includes('proceedings')
    ) {
      category = 'Research';
      type = 'Research Paper';
      author = 'Academic Publisher';
    } else if (
      lower.includes('insurance') ||
      lower.includes('policy number') ||
      lower.includes('premium')
    ) {
      category = 'Finance';
      type = 'Insurance Policy';
      author = this._extractAuthority(text, ['insurance', 'assurance', 'takaful', 'ltd', 'corp']) || 'Insurance Provider';
    } else if (
      lower.includes('salary slip') ||
      lower.includes('payslip') ||
      lower.includes('payroll') ||
      lower.includes('offer letter') ||
      lower.includes('experience letter')
    ) {
      category = 'Career';
      type = lower.includes('offer')
        ? 'Offer Letter'
        : lower.includes('experience')
          ? 'Experience Letter'
          : 'Salary Slip';
      author = this._extractAuthority(text, ['ltd', 'inc', 'corp', 'technologies', 'systems', 'hr']) || 'Employer';
    } else if (
      lower.includes('prescription') ||
      lower.includes('diagnosis') ||
      lower.includes('hospital') ||
      lower.includes('clinic') ||
      lower.includes('lab report') ||
      lower.includes('patient')
    ) {
      category = 'Other';
      type = lower.includes('lab') ? 'Medical Lab Report' : 'Medical Prescription';
      author = this._extractAuthority(text, ['hospital', 'clinic', 'medical', 'laboratory', 'lab', 'dr.']) || 'Healthcare Provider';
    } else if (
      lower.includes('flight') ||
      lower.includes('boarding pass') ||
      lower.includes('itinerary') ||
      lower.includes('pnr') ||
      lower.includes('airline') ||
      lower.includes('ticket')
    ) {
      category = 'Other';
      type = 'Travel Ticket / Itinerary';
      author = this._extractAuthority(text, ['airlines', 'airways', 'aviation', 'railways', 'travel']) || 'Travel Carrier';
    } else if (
      lower.includes('curriculum vitae') ||
      lower.includes('resume') ||
      lower.includes('work experience') ||
      nameLower.includes('cv') ||
      nameLower.includes('resume')
    ) {
      category = 'Career';
      type = 'Curriculum Vitae';
      author = 'Candidate Profile';
    } else if (
      nameLower.endsWith('.pptx') ||
      lower.includes('slide deck') ||
      lower.includes('presentation')
    ) {
      category = 'Presentations';
      type = 'Slide Deck';
      author = 'Presenter';
    }

    // 2. Expiry Date Extraction
    expiry = this._extractExpiryDate(text);

    // 3. Summary Generation (strip code-like lines and weird symbol bullets)
    const cleanLines = (text || '')
      .split('\n')
      .map((l) => l.replace(/[\uf000-\uf8ff]/g, '•').trim())
      .filter((l) => l.length > 20 && !/[;{}]/.test(l));
    const summary = cleanLines.length > 0
      ? cleanLines.slice(0, 2).join(' ')
      : `Extracted record for ${originalName || type}.`;

    // 4. Clean Suggested Name (replace generic camera/web names like "images (1)" with descriptive name)
    const cleanBase = originalName
      .replace(/\.[^/.]+$/, '')
      .replace(/[_-]/g, ' ')
      .trim();
    const isGenericFilename = /^(images?|img|photo|scan|doc|document|download|screenshot|unnamed)(\s*\(\d+\))?$/i.test(cleanBase);

    let suggestedName = cleanBase.length > 3 ? cleanBase : `${category} ${type}`;
    if (isGenericFilename) {
      // Extract holder name if present on the next single line (e.g. "Name\nSaif Ullah" on CNIC/Passport)
      const holderMatch = (text || '').match(/(?:^|\n)[ \t]*(?:Name|Holder)[ \t]*[:\r\n]+[ \t]*([A-Z][a-zA-Z]+(?:[ \t]+[A-Z][a-zA-Z]+){0,3})/);
      if (holderMatch && holderMatch[1]) {
        suggestedName = `${type} - ${holderMatch[1].trim()}`;
      } else {
        suggestedName = type !== 'Document' ? type : `${category} Document`;
      }
    }

    return {
      category,
      type,
      author,
      expiry,
      summary,
      suggestedName,
    };
  }

  /**
   * Ensemble classification: filename + extension + keyword signals + optional LLM signal.
   * Below confidence threshold -> 'uncategorized' (never poison retrieval filters with a guess).
   */
  static ensembleAnalyze({ text = '', originalName = '', name = '', llmCategory = '', llmConfidence = 0, llmEvidence = [] } = {}) {
    const base = this.analyze(text, originalName || name);
    const lower = String(text || '');
    const evidence = [];
    const signalCounts = {};

    // 1) Keyword signals
    let keywordCategory = '';
    let keywordMatches = 0;
    for (const [cat, rx] of Object.entries(CATEGORY_KEYWORDS)) {
      const matches = (lower.match(rx) || []).length;
      if (matches > 0) signalCounts[cat] = (signalCounts[cat] || 0) + matches;
      if (matches > keywordMatches) {
        keywordMatches = matches;
        keywordCategory = cat;
      }
    }
    if (keywordCategory) evidence.push(`keyword:${keywordCategory}(${keywordMatches})`);

    // 2) Filename signal
    const fNameCat = filenameCategory(originalName, name);
    if (fNameCat) evidence.push(`filename:${fNameCat}`);

    // 3) Extension signal
    const ext = String(originalName || '').toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] || '';
    let extCategory = '';
    if (['pptx', 'ppt', 'odp'].includes(ext)) extCategory = 'Presentations';
    else if (['xlsx', 'xls', 'csv'].includes(ext)) extCategory = 'Finance';
    if (extCategory) evidence.push(`extension:${extCategory}`);

    // 4) LLM signal
    const llmValid = llmCategory && VALID_CATEGORIES.has(llmCategory);
    if (llmValid) evidence.push(`llm:${llmCategory}(${Number(llmConfidence || 0).toFixed(2)})`);

    // Weighted vote
    const scores = {};
    const add = (cat, w) => { if (cat && cat !== 'Other') scores[cat] = (scores[cat] || 0) + w; };
    if (keywordCategory) add(keywordCategory, 0.5 + Math.min(0.3, keywordMatches * 0.1));
    if (fNameCat) add(fNameCat, 0.35);
    if (extCategory) add(extCategory, 0.25);
    if (llmValid) add(llmCategory, 0.5 * Math.max(0.2, Number(llmConfidence) || 0.5));
    if (base.category && base.category !== 'Other' && !keywordCategory) add(base.category, 0.2);

    const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
    let category = ranked.length > 0 ? ranked[0][0] : 'uncategorized';
    let confidence = 0.2;

    if (category !== 'uncategorized') {
      const supporters = new Set();
      if (keywordCategory === category) supporters.add('keyword');
      if (fNameCat === category) supporters.add('filename');
      if (extCategory === category) supporters.add('extension');
      if (llmValid && llmCategory === category) supporters.add('llm');
      if (base.category === category && base.category !== 'Other') supporters.add('rules');
      const llmBoost = llmValid && llmCategory === category ? 0.15 * (Number(llmConfidence) || 0.5) : 0;
      confidence = 0.38 + 0.1 * Math.min(3, keywordMatches) + (fNameCat === category ? 0.2 : 0) + (extCategory === category ? 0.1 : 0) + llmBoost;
      if (supporters.size === 1 && keywordMatches <= 1) confidence = Math.min(confidence, 0.5);
      if (ranked.length > 1 && ranked[0][1] - ranked[1][1] < 0.1) confidence -= 0.1;
      confidence = Math.max(0.2, Math.min(0.98, Number(confidence.toFixed(2))));
      if (supporters.size === 0) confidence = 0.2;
    }

    const threshold = ragConfig.classification.confidenceThreshold;
    const belowThreshold = confidence < threshold || category === 'uncategorized';

    return {
      ...base,
      category: belowThreshold ? 'uncategorized' : category,
      candidateCategory: category,
      confidence,
      threshold,
      belowThreshold,
      evidence,
      source: 'ensemble',
      llmCategory: llmValid ? llmCategory : null,
    };
  }

  static _extractAuthority(text, keywords) {
    const lines = (text || '').split('\n');
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.length > 80) continue;
      // Never pick SQL, JSON, HTML, or source code snippets as issuing authority
      if (/[;{}()=<>]|\b(create|select|insert|alter|drop|table|database|where|from)\b/i.test(trimmed)) {
        continue;
      }
      const lowerLine = trimmed.toLowerCase();
      for (const kw of keywords) {
        if (lowerLine.includes(kw)) {
          return trimmed;
        }
      }
    }
    return null;
  }

  static _extractExpiryDate(text) {
    // Matches "Date of Expiry\n12.06.2020", "Expiry: 2027-04-18", "Valid until April 18, 2029", etc.
    const raw = text || '';
    const ymdLabel = raw.match(/(?:date\s+of\s+expiry|expir(?:y|es|ed)?\s*(?:date)?|valid\s+(?:until|through))[\s:]*\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/i);
    if (ymdLabel) {
      const y = parseInt(ymdLabel[1], 10);
      const m = parseInt(ymdLabel[2], 10);
      const d = parseInt(ymdLabel[3], 10);
      if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
        return new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
      }
    }

    const dmyLabel = raw.match(/(?:date\s+of\s+expiry|expir(?:y|es|ed)?\s*(?:date)?|valid\s+(?:until|through))[\s:]*\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b/i);
    if (dmyLabel) {
      let a = parseInt(dmyLabel[1], 10);
      let b = parseInt(dmyLabel[2], 10);
      const y = parseInt(dmyLabel[3], 10);
      // Treat DD.MM.YYYY / DD-MM-YYYY as day-first unless second number > 12 (MM/DD/YYYY)
      let day = a;
      let month = b;
      if (b > 12 && a <= 12) {
        month = a;
        day = b;
      }
      if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
        return new Date(Date.UTC(y, month - 1, day, 12, 0, 0));
      }
    }

    const textual = raw.match(/(?:date\s+of\s+expiry|expir(?:y|es|ed)?\s*(?:date)?|valid\s+(?:until|through))[\s:]*([A-Za-z]+\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4})/i);
    if (textual) {
      const parsed = Date.parse(textual[1].replace(/(st|nd|rd|th)/i, ''));
      if (!isNaN(parsed)) {
        const dt = new Date(parsed);
        return new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate(), 12, 0, 0));
      }
    }

    const bareYmd = raw.match(/\b(\d{4})[-/.](\d{2})[-/.](\d{2})\b/);
    if (bareYmd) {
      const y = parseInt(bareYmd[1], 10);
      const m = parseInt(bareYmd[2], 10);
      const d = parseInt(bareYmd[3], 10);
      if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
        return new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
      }
    }

    return null;
  }

  /**
   * Dynamically detects document role/modality from structure and content signals.
   * Zero hardcoded filenames or subject rules.
   * @returns {'question_paper'|'solved_submission'|'lab_manual'|'lecture_notes'|'general'}
   */
  static detectDocumentRole(text = '', name = '', originalName = '') {
    const t = String(text || '').slice(0, 6000);
    const title = `${name || ''} ${originalName || ''}`.toLowerCase();

    const questionSignals =
      (/\b(?:total\s*marks|max(?:imum)?\s*marks|marks\s*:\s*\d+)\b/i.test(t) ? 2 : 0) +
      (/\b(?:due\s*date|submission\s*date|deadline)\b/i.test(t) ? 2 : 0) +
      (/\b(?:attempt\s+all\s+questions|instructions|answer\s+all\s+questions|show\s+all\s+calculations)\b/i.test(t) ? 2 : 0);

    const solvedSignals =
      (/\b(?:roll\s*no|sap\s*id|reg(?:istration)?\s*no|bscs|bsse|submitted\s+by)\b/i.test(t) ? 2 : 0) +
      (/\b(?:solution|solved|ans\s*:|answer\s*:|hence\s+proved)\b/i.test(t) ? 2 : 0) +
      ((t.match(/(?:mean|median|midpoint|sum|tmean|tx|ty)\s*=|=>|\[\s*\d+\s+\d+/gi) || []).length >= 2 ? 3 : 0);

    const labSignals =
      (/\b(?:lab\s*(?:no\.?|#)?\s*\d+|google\s*colab|apparatus|objective\s*:|experiment\s*\d+)\b/i.test(t) || /\blab\b/i.test(title) ? 2 : 0);

    const slideSignals =
      ((t.match(/\bslide\s+\d+\s*:/gi) || []).length >= 2 || /\.(?:pptx|ppt|odp)$/i.test(originalName || '') ? 3 : 0);

    if (questionSignals >= 3 && solvedSignals < 3) return 'question_paper';
    if (solvedSignals >= 3 && questionSignals < 4) return 'solved_submission';
    if (labSignals >= 2 && solvedSignals < 3 && questionSignals < 3) return 'lab_manual';
    if (slideSignals >= 3) return 'lecture_notes';
    return 'general';
  }
}

module.exports = ClassifierService;

