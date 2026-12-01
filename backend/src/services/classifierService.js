// Document Classifier & Metadata Extractor (UC06)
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

    // 1. Classification & Type Detection
    if (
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
        : 'Degree Certificate';
      author = this._extractAuthority(text, ['university', 'college', 'institute', 'academy']) || 'Academic Institution';
    } else if (
      lower.includes('passport') ||
      lower.includes('national identity') ||
      lower.includes('cnic') ||
      lower.includes('citizen') ||
      lower.includes('nationality')
    ) {
      category = 'Identity';
      type = 'Passport / Identity Document';
      author = this._extractAuthority(text, ['republic', 'government', 'authority', 'immigration', 'department']) || 'Government Authority';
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

    // 3. Summary Generation
    const cleanLines = (text || '')
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 20);
    const summary = cleanLines.length > 0
      ? cleanLines.slice(0, 2).join(' ')
      : `Extracted record for ${originalName || type}.`;

    // 4. Clean Suggested Name
    const cleanBase = originalName
      .replace(/\.[^/.]+$/, '')
      .replace(/[_-]/g, ' ')
      .trim();
    const suggestedName = cleanBase.length > 3 ? cleanBase : `${category} ${type}`;

    return {
      category,
      type,
      author,
      expiry,
      summary,
      suggestedName,
    };
  }

  static _extractAuthority(text, keywords) {
    const lines = text.split('\n');
    for (const line of lines) {
      const lowerLine = line.toLowerCase();
      for (const kw of keywords) {
        if (lowerLine.includes(kw) && line.length < 80) {
          return line.trim();
        }
      }
    }
    return null;
  }

  static _extractExpiryDate(text) {
    // Looks for patterns like "Expiry: 2027-04-18" or "Expires: 18/04/2027" or "Valid until: 2026-10-09"
    const expiryRegexes = [
      /(?:expir(?:y|es|ed)?|valid until|valid through)[:\s]+(\d{4}[-/.]\d{1,2}[-/.]\d{1,2})/i,
      /(?:expir(?:y|es|ed)?|valid until|valid through)[:\s]+(\d{1,2}[-/.]\d{1,2}[-/.]\d{4})/i,
      /(\d{4}[-/.]\d{2}[-/.]\d{2})/,
    ];

    for (const regex of expiryRegexes) {
      const match = text.match(regex);
      if (match && match[1]) {
        const rawDate = match[1].replace(/[/.]/g, '-');
        const parsed = new Date(rawDate);
        if (!isNaN(parsed.getTime())) {
          return parsed;
        }
      }
    }
    return null;
  }
}

module.exports = ClassifierService;

