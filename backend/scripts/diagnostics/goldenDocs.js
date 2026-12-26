// Golden-dataset document corpus (mirrors backend/scripts/evaluateRag.js seedLibrary) for offline diagnostics.
const in15Days = new Date(Date.now() + 15 * 24 * 60 * 60 * 1000);

const GOLDEN_DOCS = [
  {
    name: 'Official Passport', originalName: 'passport.pdf', expectedCategory: 'Identity',
    category: 'Identity', type: 'Passport', author: 'Ministry of Interior',
    expiry: new Date('2029-04-18T00:00:00.000Z'),
    text: 'Government of Pakistan International Passport issued by Ministry of Interior. Passport Number A982341. Valid until April 18, 2029. Holder: Muhammad Ali.',
    summary: 'International Passport A982341 valid until April 18, 2029.',
  },
  {
    name: 'Pakistan National Identity Card', originalName: 'cnic.pdf', expectedCategory: 'Identity',
    category: 'Identity', type: 'CNIC', author: 'NADRA Pakistan',
    expiry: new Date('2028-09-30T00:00:00.000Z'),
    text: 'PAKISTAN National Identity Card issued by NADRA Pakistan. Name: Muhammad Ali. Father Name: Tariq Mahmood. Identity Number 35202-1234567-1. Date of Birth 12.05.1999. Date of Expiry 30.09.2028.',
    summary: 'CNIC 35202-1234567-1 issued by NADRA Pakistan.',
  },
  {
    name: 'BSCS University Degree', originalName: 'degree.pdf', expectedCategory: 'Academic',
    category: 'Academic', type: 'Degree Certificate', author: 'Riphah International University',
    text: 'Bachelor of Science in Computer Science (BSCS) Degree Certificate awarded by Riphah International University to Muhammad Ali on June 15, 2024.',
    summary: 'BSCS Degree Certificate from Riphah International University.',
  },
  {
    name: 'Degree Academic Transcript', originalName: 'transcript.pdf', expectedCategory: 'Academic',
    category: 'Academic', type: 'University Transcript', author: 'Riphah International University',
    text: 'Official Academic Transcript from Riphah International University. Program: BSCS Data Science & Computer Vision. Total GPA 3.89 on scale of 4.0.',
    summary: 'University Transcript with Total GPA 3.89.',
  },
  {
    name: 'Muhammad Ali CV', originalName: 'cv.pdf', expectedCategory: 'Career',
    category: 'Career', type: 'CV / Resume', author: 'Muhammad Ali',
    text: 'Curriculum Vitae (CV) of Muhammad Ali. Skills: Flutter, Node.js, Python, Machine Learning, Qdrant Vector DB. Experience: Software Engineer Intern at TechCorp 2024.',
    summary: 'CV listing Flutter, Node.js, Python, and ML skills.',
  },
  {
    name: 'Monthly Bank Statement', originalName: 'bank_statement.pdf', expectedCategory: 'Finance',
    category: 'Finance', type: 'Bank Statement', author: 'HBL Bank',
    text: 'HBL Bank Monthly Bank Statement for Account PK99HABB00112233. Closing Balance: 450000 PKR as of October 31, 2026.',
    summary: 'HBL Bank Statement showing 450000 PKR closing balance.',
  },
  {
    name: 'Computer Vision Research Paper', originalName: 'research_paper.pdf', expectedCategory: 'Research',
    category: 'Research', type: 'Research Paper', author: 'IEEE / Muhammad Ali',
    text: 'Research Paper Title: Hybrid Quantization for Edge Neural Networks. Authors: Muhammad Ali. Evaluates 8-bit quantization achieving 94.2% top-1 accuracy on CIFAR-100.',
    summary: 'IEEE Research Paper on Hybrid Quantization (94.2% accuracy).',
  },
  {
    name: 'FYP Defense Slide Deck', originalName: 'slide_deck.pptx', expectedCategory: 'Presentations',
    category: 'Presentations', type: 'Presentation', author: 'DocSphereAI Team',
    text: 'Final Year Project (FYP) Defense Presentation Slide Deck for DocSphereAI. 18 slides covering Grounded RAG, Qdrant Vector Search, Hybrid BM25, and Gemini Vision OCR.',
    summary: '18-slide FYP defense presentation for DocSphereAI.',
  },
  {
    name: 'Driving Licence', originalName: 'licence.pdf', expectedCategory: 'Licence',
    category: 'Licence', type: 'Driving Licence', author: 'Islamabad Traffic Police', expiry: in15Days,
    text: 'Islamabad Traffic Police Driving Licence Number ITP-88421. Valid for LTV cars. Expiring within 15 days.',
    summary: 'Driving Licence expiring soon.',
  },
  {
    name: 'Regular Languages Notes', originalName: 'regular_languages_notes.pdf', expectedCategory: 'Academic',
    category: 'Academic', type: 'Course Notes', status: 'Ready',
    text: 'Symbolic patterns describe sets of strings using concatenation, alternation, and Kleene closure. Finite-state recognizers accept strings described by these patterns. The notes compare equivalent pattern expressions and state machines.',
    summary: 'Notes on symbolic string patterns, operations, and finite-state recognition.',
    topics: ['formal languages', 'symbolic patterns', 'finite-state recognition'],
    concepts: ['concatenation', 'alternation', 'Kleene closure', 'finite-state recognizers'],
    subjectArea: 'Formal language methods',
  },
  {
    name: 'State Transition Notes', originalName: 'state_transition_notes.pdf', expectedCategory: 'Academic',
    category: 'Academic', type: 'Course Notes', status: 'Ready',
    text: 'An input symbol moves a system between named states. Acceptance depends on reaching designated final states. Transition tables describe which input sequences are accepted.',
    summary: 'State transitions and acceptance conditions for sequences.',
    topics: ['state transitions', 'sequence acceptance'],
    concepts: ['transition tables', 'acceptance states', 'input sequences'],
    subjectArea: 'Finite-state systems',
  },
  {
    name: 'Hidden Private Note', originalName: 'hidden_note.pdf', expectedCategory: 'Other',
    category: 'Other', type: 'Private Note', author: 'Self', hidden: true,
    text: 'Hidden private note secret code 778899 and personal diary.',
    summary: 'Hidden private note.',
  },
];

module.exports = { GOLDEN_DOCS };
