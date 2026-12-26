const test = require('node:test');
const assert = require('node:assert/strict');

const ClassifierService = require('../src/services/classifierService');
const { isCodeOrStructuredText, assessChunkQuality } = require('../src/services/pageQuality');
const {
  detectQueryRoleIntent,
  resolveTier0Lock,
} = require('../src/services/assistant/entityLock');

test('Dynamic document role detector distinguishes question paper, solved submission, and lab manual', () => {
  const qpText = 'Course Title\nAssignment No: 2\nTotal Marks: 20\nDue Date: 24/12/2026\nInstructions: Attempt all questions. Show all calculations.';
  const solvedText = 'Student Name\nBSCS 7B\nRoll No: 50259\nQ1 Solution:\n[ 0 0 0 ]\nmean = 43.89, median = 20, midpoint = 127.5\nHence proved.';
  const labText = 'Lab 11: Object Detection\nGoogle Colab\nObjective: Implement bounding boxes and IoU.\nExperiment 1';

  assert.equal(ClassifierService.detectDocumentRole(qpText, 'Assignment 2', 'Assignment_2.pdf'), 'question_paper');
  assert.equal(ClassifierService.detectDocumentRole(solvedText, 'Submission 2', 'sub2.pdf'), 'solved_submission');
  assert.equal(ClassifierService.detectDocumentRole(labText, 'Lab 11', 'Lab_11.docx'), 'lab_manual');
});

test('Role qualifiers disambiguate question paper vs solved copy sharing same assignment title', () => {
  const catalog = [
    {
      _id: 'role-qp',
      name: 'Module Assignment 2',
      originalName: 'Module_Assignment_2.pdf',
      docRole: 'question_paper',
      status: 'Ready',
      chunkCount: 10,
      summary: 'Module Assignment 2 worth 20 total marks, due date 24/12/2026.',
      headText: 'Total Marks 20 Due Date 24/12/2026 Instructions Attempt all questions.',
    },
    {
      _id: 'role-sol',
      name: 'submissions_mod2',
      originalName: 'submissions_mod2.pdf',
      docRole: 'solved_submission',
      status: 'Ready',
      chunkCount: 15,
      summary: 'Solved calculations for Module Assignment 2 including noise filter numerical.',
      headText: 'Roll No 50259 Q3 noise filter numerical median = 10 mean = 37.22.',
    },
  ];

  assert.equal(detectQueryRoleIntent('assignment 2 ka question paper dikhao jisme total marks aur due date ho'), 'question_paper');
  assert.equal(detectQueryRoleIntent('wo wali solved copy chahiye jisme numerical hai'), 'solved_submission');

  const qpLock = resolveTier0Lock('assignment 2 ka question paper dikhao jisme total marks aur due date likhi hai', [], catalog);
  assert.equal(qpLock.lockedDoc?._id, 'role-qp');

  const solLock = resolveTier0Lock('wo wali solved copy chahiye jisme noise filter numerical hai', [], catalog);
  assert.equal(solLock.lockedDoc?._id, 'role-sol');
});

test('OCR quality gate preserves handwritten math matrices and calculation blocks', () => {
  const mathBlock = 'a) Transition by (+1, +1)\n[ 0 0 0 0 0 ]\n[ 0 10 20 30 40 ]\nmean = 37.22, median = 10';
  assert.equal(isCodeOrStructuredText(mathBlock), true);
  const res = assessChunkQuality(mathBlock, { ocrConfidence: 65, sourceQuality: 'ocr_clean' });
  assert.equal(res.lowQuality, false);
});

test('Follow-up anchor ("jo tune pehle...") locks active doc from conversation history', () => {
  const catalog = [
    { _id: 'doc-x', name: 'Sample Task 2', docRole: 'solved_submission', status: 'Ready', chunkCount: 10 },
    { _id: 'doc-y', name: 'Other Task 2', docRole: 'question_paper', status: 'Ready', chunkCount: 10 },
  ];
  const history = [{ role: 'assistant', docIds: ['doc-x'], docNames: ['Sample Task 2'] }];
  const lock = resolveTier0Lock('jo tune pehle matrix diya tha usme +1 +1 ke baad kya bana?', history, catalog);
  assert.equal(lock.lockedDoc?._id, 'doc-x');
  assert.equal(lock.matchType, 'followup_history');
  assert.equal(lock.isLookupIntent, false);
});

test('Synthetic domain pair 1 (Finance): disambiguates budget sheet vs audit findings and preserves numeric calculations', () => {
  const catalog = [
    {
      _id: 'fin-qp',
      name: 'Quarterly Review 3',
      originalName: 'Quarterly_Review_3_Instructions.pdf',
      docRole: 'question_paper',
      status: 'Ready',
      chunkCount: 8,
      summary: 'Quarterly Review 3 instructions, total marks 50, due date 15/08/2026.',
      headText: 'Total Marks: 50 Due Date: 15/08/2026 Attempt all sections.',
    },
    {
      _id: 'fin-sol',
      name: 'q3_ledger_workings',
      originalName: 'q3_ledger_workings.pdf',
      docRole: 'solved_submission',
      status: 'Ready',
      chunkCount: 12,
      summary: 'Solved financial variance workings showing net margin = 18.45% and EBITDA = 412000.',
      headText: 'Roll No: 9012 Solution: net margin = 18.45% EBITDA = 412000.',
    },
  ];

  const lock1 = resolveTier0Lock('quarterly review 3 ka question paper dikhao jisme total marks aur due date hai', [], catalog);
  assert.equal(lock1.lockedDoc?._id, 'fin-qp');

  const lock2 = resolveTier0Lock('wo wali solved copy chahiye jisme net margin aur EBITDA ka numerical hai', [], catalog);
  assert.equal(lock2.lockedDoc?._id, 'fin-sol');
});

test('Synthetic domain pair 2 (Civil Engineering): disambiguates beam load lab vs solved calculations', () => {
  const catalog = [
    {
      _id: 'civ-lab',
      name: 'Structural Lab 4',
      originalName: 'Structural_Lab_4.docx',
      docRole: 'lab_manual',
      status: 'Ready',
      chunkCount: 9,
      summary: 'Lab 4 experiment objective for cantilever beam deflection testing.',
      headText: 'Lab 4 Objective: Measure cantilever beam deflection under point load.',
    },
    {
      _id: 'civ-sol',
      name: 'beam_calc_sheet',
      originalName: 'beam_calc_sheet.pdf',
      docRole: 'solved_submission',
      status: 'Ready',
      chunkCount: 11,
      summary: 'Handwritten solved calculations for bending moment = 64.5 kNm and shear = 19.2 kN.',
      headText: 'Reg No 4412 Solved numerical: bending moment = 64.5 kNm shear = 19.2 kN.',
    },
  ];

  const lockLab = resolveTier0Lock('structural lab 4 experiment manual dikhao', [], catalog);
  assert.equal(lockLab.lockedDoc?._id, 'civ-lab');

  const lockCalc = resolveTier0Lock('wo wali solved copy chahiye jisme bending moment numerical hai', [], catalog);
  assert.equal(lockCalc.lockedDoc?._id, 'civ-sol');
});

test('Section-boundary alignment prevents Q4/Q5 boundary bleed and ranks Q3 numerical chunk #1', async () => {
  const mongoose = require('mongoose');
  const Document = require('../src/models/Document');
  const Chunk = require('../src/models/Chunk');
  const { retrieveCandidates } = require('../src/services/assistant/retrieval');

  const docId = new mongoose.Types.ObjectId();
  const userId = new mongoose.Types.ObjectId();
  const origDocFindOne = Document.findOne;
  const origChunkFind = Chunk.find;

  const syntheticChunks = [
    {
      _id: new mongoose.Types.ObjectId(),
      docId,
      docName: 'Physics Workings 3',
      pageNo: 3,
      pageNumber: 3,
      chunkIndex: 0,
      textOriginal: 'Q3. Thermal conductivity experiment\n(a) Sample shows rapid heat loss in copper rod.',
    },
    {
      _id: new mongoose.Types.ObjectId(),
      docId,
      docName: 'Physics Workings 3',
      pageNo: 4,
      pageNumber: 4,
      chunkIndex: 1,
      textOriginal: 'Sorted value = 12, 12, 12, 12, 48\nMiddle Point = 12\nc) Mean = 96 / 5 -> 19.2\nQ4. Next topic',
    },
    {
      _id: new mongoose.Types.ObjectId(),
      docId,
      docName: 'Physics Workings 3',
      pageNo: 6,
      pageNumber: 6,
      chunkIndex: 2,
      textOriginal: 'Sum = 140/7\nTmean = 20\nQ5. Lab guidelines\nFor thermal conductivity, always insulate the copper rod.',
    },
  ];

  Document.findOne = () => ({
    select: () => ({
      lean: async () => ({
        _id: docId,
        name: 'Physics Workings 3',
        originalName: 'Physics_Workings_3.pdf',
        type: 'Document',
        category: 'Academic',
        text: 'Roll No 101 Q3. Thermal conductivity Mean = 19.2',
      }),
    }),
  });
  Chunk.find = () => ({
    select: () => ({
      sort: () => ({
        lean: async () => syntheticChunks,
      }),
    }),
  });

  try {
    const res = await retrieveCandidates(
      { lockedDocId: String(docId), resolved_query: 'thermal conductivity numerical' },
      'wo wali solved copy chahiye jisme thermal conductivity ka numerical hai',
      String(userId)
    );
    assert.equal(res.chunks[0].pageNumber, 4);
    assert.ok(res.chunks[0].textOriginal.includes('19.2'));
  } finally {
    Document.findOne = origDocFindOne;
    Chunk.find = origChunkFind;
  }
});
