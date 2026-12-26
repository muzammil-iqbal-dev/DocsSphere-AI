// Repairs RTL (Urdu) text layers whose PDF stores glyphs in visual (reversed) order.
// Detection is dictionary-driven per line so logical-order Urdu text is left untouched.

const RTL_COMMON_WORDS = [
  'اور', 'کی', 'کے', 'کا', 'میں', 'سے', 'ہے', 'ہیں', 'نہیں', 'یہ', 'وہ', 'کو', 'پر',
  'ایک', 'کہ', 'بھی', 'کیا', 'کریں', 'کرنا', 'کرنے', 'جاتی', 'جاتا', 'جیسے', 'لیے',
  'دستاویز', 'دستاویزات', 'تلاش', 'معلومات', 'صفحہ', 'صفحات', 'اردو', 'ٹیسٹ', 'سیمنٹک',
  'سرچ', 'طلبہ', 'طلب', 'فیس', 'تعلیم', 'تعلیمی', 'اداروں', 'ادارہ', 'یونیورسٹی',
  'پاسپورٹ', 'کمپیوٹر', 'نظام', 'سوالات', 'سوال', 'ذاتی', 'قومی', 'شناختی', 'کارڈ',
  'بینک', 'درخواست', 'رپورٹ', 'فائل', 'مواد', 'موضوعات', 'خاص', 'عام', 'پہلا', 'اول',
  'دوسرا', 'دوم', 'سکتا', 'سکتے', 'ہوتا', 'ہوتی', 'ہوتے', 'گئی', 'گیا', 'دیں', 'دیا',
  'آسان', 'محفوظ', 'ریکارڈ', 'تفصیلات', 'حاضری', 'امتحانی', 'نتائج', 'فیصلہ', 'انتظامی',
  'طریقوں', 'تبدیل', 'جدید', 'ٹیکنالوجی', 'پاکستان', 'معاملات', 'وصول', 'بعض', 'لیکن',
  'متوقع', 'نتیجہ', 'نتیجے', 'متعدد', 'متعلق', 'متعلقہ', 'صحیح', 'غلط', 'جواب', 'پیراگراف',
  'الفاظ', 'معیار', 'کامیابی', 'درست', 'واپس', 'آنا', 'چاہیے', 'چائیں', 'چاہیئے', 'کرنے', 'کرنا',
  'کرتے', 'کرتی', 'رکھا', 'جائے', 'جائے', 'دوسرے', 'دوسری', 'پہلی', 'پہلے', 'پڑھائی', 'بچوں',
  'اساتذہ', 'اساتذ', 'استاد', 'کلاس', 'اسکول', 'تعلیمی', 'ادارے', 'اداروں', 'طلبہ', 'والدین',
  'کتابیں', 'کتاب', 'مطالعہ', 'معلومات', 'تحقیقی', 'اخبارات', 'دستیاب', 'علاقوں', 'بس', 'سہولت',
  'سہولیات', 'ذمہ', 'ذم', 'داریاں', 'داری', 'غیر', 'حاضری', 'موجودگی', 'امتحانات', 'قابلیت',
  'جانچنے', 'جانچ', 'کمزور', 'کارکردگی', 'مدد', 'مسائل', 'اثر', 'اقدامات', 'منظم', 'ڈیٹا',
  'محفوظ', 'تلاش', 'سوالات', 'سوال', 'تاکہ', 'تاکہ', 'لیکن', 'اگر', 'تو', 'پھر', 'سب', 'کچھ',
];

function countUrduChars(text) {
  return (String(text || '').match(/[\u0600-\u06FF]/g) || []).length;
}

function countLatinChars(text) {
  return (String(text || '').match(/[A-Za-z]/g) || []).length;
}

function countReplacementChars(text) {
  return (String(text || '').match(/\uFFFD/g) || []).length;
}

function normalizeForTokens(text) {
  return String(text || '')
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[\u200E\u200F\u202A-\u202E]/g, '');
}

function countRtlWordHits(text) {
  const tokens = normalizeForTokens(text).match(/[\u0600-\u06FF]+/g) || [];
  let hits = 0;
  for (const token of tokens) {
    if (RTL_COMMON_WORDS.includes(token)) hits++;
  }
  return hits;
}

function reverseChars(text) {
  return Array.from(String(text || '')).reverse().join('');
}

function isReversedRtlLine(line) {
  const urdu = countUrduChars(line);
  if (urdu < 3) return false;
  const originalHits = countRtlWordHits(line);
  const reversedHits = countRtlWordHits(reverseChars(line));
  // Only repair when reversing clearly increases known-word matches; never corrupt logical text.
  return reversedHits > originalHits && reversedHits >= 1;
}

function repairReversedRtlLine(line) {
  let out = reverseChars(line);
  // Restore contiguous Latin/digit runs (e.g. "tnemucoD udrU ymmuD" -> "Dummy Urdu Document").
  out = out.replace(/[A-Za-z0-9][A-Za-z0-9 .,:/+@_()'\-]*[A-Za-z0-9]|[A-Za-z0-9]/g, (m) => reverseChars(m));
  // Move reversed list numbering (".1") back to the start ("1. ").
  out = out.replace(/^(.*?\S)\s*\.(\d+)\s*$/, '$2. $1');
  return out;
}

function analyzeRtlLine(line) {
  return {
    urduChars: countUrduChars(line),
    latinChars: countLatinChars(line),
    replacementChars: countReplacementChars(line),
    originalWordHits: countRtlWordHits(line),
    reversedWordHits: countRtlWordHits(reverseChars(line)),
    looksReversed: isReversedRtlLine(line),
  };
}

function repairUrduVisualOrder(text) {
  const raw = String(text || '');
  const lines = raw.split(/\r?\n/);
  const rtlLines = lines.filter((line) => countUrduChars(line) >= 3);
  const globalOriginalHits = rtlLines.reduce((s, l) => s + countRtlWordHits(l), 0);
  const globalReversedHits = rtlLines.reduce((s, l) => s + countRtlWordHits(reverseChars(l)), 0);
  const reversedVotes = rtlLines.filter((l) => countRtlWordHits(reverseChars(l)) > countRtlWordHits(l)).length;
  const logicalVotes = rtlLines.filter((l) => countRtlWordHits(l) > countRtlWordHits(reverseChars(l))).length;
  const documentLevelReversed = (globalReversedHits > globalOriginalHits * 2 && globalReversedHits >= 3)
    || (reversedVotes >= 2 && reversedVotes > logicalVotes);
  let repairedLines = 0;
  const out = lines.map((line) => {
    const urdu = countUrduChars(line);
    const latin = countLatinChars(line);
    const originalHits = countRtlWordHits(line);
    const reversedHits = countRtlWordHits(reverseChars(line));
    let mustRepair = isReversedRtlLine(line);
    // When the document is clearly stored in visual order, also repair short Urdu-only lines
    // that have no dictionary signal either way (e.g. reversed section labels).
    if (!mustRepair && documentLevelReversed && urdu >= 3 && latin === 0 && originalHits === 0 && reversedHits === 0) {
      mustRepair = true;
    }
    if (!mustRepair) return line;
    repairedLines++;
    return repairReversedRtlLine(line);
  });
  return { text: out.join('\n'), repairedLines, totalLines: lines.length, changed: repairedLines > 0, documentLevelReversed };
}

function analyzeUrduExtraction(text) {
  const raw = String(text || '');
  const repaired = repairUrduVisualOrder(raw);
  const lines = raw.split(/\r?\n/).filter((l) => l.trim());
  const reversedCandidateLines = lines.filter((l) => isReversedRtlLine(l)).length;
  const lineDetails = lines.slice(0, 200).map((l, i) => ({ line: i + 1, ...analyzeRtlLine(l) }));
  return {
    documentLevelReversed: repaired.documentLevelReversed,
    charCount: raw.length,
    urduChars: countUrduChars(raw),
    latinChars: countLatinChars(raw),
    replacementChars: countReplacementChars(raw),
    replacementRate: raw.length ? Number((countReplacementChars(raw) / raw.length).toFixed(4)) : 0,
    forwardWordHits: countRtlWordHits(raw),
    reversedWordHits: countRtlWordHits(reverseChars(raw)),
    reversedCandidateLines,
    totalNonEmptyLines: lines.length,
    repairedLines: repaired.repairedLines,
    repairedForwardWordHits: countRtlWordHits(repaired.text),
    repairedReversedWordHits: countRtlWordHits(reverseChars(repaired.text)),
    repairedTextLength: repaired.text.length,
    textOrder: reversedCandidateLines > 0 ? 'visual_reversed_repaired' : 'logical_or_latin',
    lineDetails,
  };
}

module.exports = {
  RTL_COMMON_WORDS,
  countUrduChars,
  countLatinChars,
  countReplacementChars,
  countRtlWordHits,
  reverseChars,
  isReversedRtlLine,
  repairReversedRtlLine,
  repairUrduVisualOrder,
  analyzeUrduExtraction,
};
