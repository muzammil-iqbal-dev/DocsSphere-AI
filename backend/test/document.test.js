// Comprehensive Automated Test Suite for 02 Document Processing Module
process.env.NODE_ENV = 'test';
require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const mongoose = require('mongoose');
const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const jwt = require('jsonwebtoken');

const User = require('../src/models/User');
const Document = require('../src/models/Document');
const ClassifierService = require('../src/services/classifierService');
const OcrService = require('../src/services/ocrService');
const authRoutes = require('../src/routes/authRoutes');
const documentRoutes = require('../src/routes/documentRoutes');

let server;
let baseUrl;
let testOwnerToken;
let testOwnerId;
let testOtherOwnerToken;
let testOtherOwnerId;
let testAdminToken;
let uploadedDocId;

before(async () => {
  await mongoose.connect(process.env.MONGODB_URI);

  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRoutes);
  app.use('/api/documents', documentRoutes);

  // Multer error handling middleware
  app.use((err, req, res, next) => {
    if (err.name === 'MulterError') {
      return res.status(400).json({ success: false, message: err.message });
    }
    if (err.message && err.message.includes('Unsupported file type')) {
      return res.status(400).json({ success: false, message: err.message });
    }
    next(err);
  });

  server = http.createServer(app);
  await new Promise((resolve) => {
    server.listen(0, () => {
      const port = server.address().port;
      baseUrl = `http://localhost:${port}/api`;
      resolve();
    });
  });

  // Clean previous test data
  const testEmail1 = 'doc_test_owner_1@example.com';
  const testEmail2 = 'doc_test_owner_2@example.com';
  const testAdminEmail = 'doc_test_admin@example.com';

  await User.deleteMany({ email: { $in: [testEmail1, testEmail2, testAdminEmail] } });

  // Create Owner 1
  const owner1 = await User.create({
    fullName: 'Doc Owner 1',
    email: testEmail1,
    password: 'Password123',
    role: 'Owner',
  });
  testOwnerId = owner1._id.toString();
  testOwnerToken = jwt.sign(
    { id: owner1._id, role: owner1.role, tv: owner1.tokenVersion || 0 },
    process.env.JWT_SECRET,
    { expiresIn: '1h' }
  );

  // Create Owner 2 (for isolation test)
  const owner2 = await User.create({
    fullName: 'Doc Owner 2',
    email: testEmail2,
    password: 'Password123',
    role: 'Owner',
  });
  testOtherOwnerId = owner2._id.toString();
  testOtherOwnerToken = jwt.sign(
    { id: owner2._id, role: owner2.role, tv: owner2.tokenVersion || 0 },
    process.env.JWT_SECRET,
    { expiresIn: '1h' }
  );

  // Create Admin
  const admin = await User.create({
    fullName: 'Doc Admin',
    email: testAdminEmail,
    password: 'Password123',
    role: 'Admin',
  });
  testAdminToken = jwt.sign(
    { id: admin._id, role: admin.role, tv: admin.tokenVersion || 0 },
    process.env.JWT_SECRET,
    { expiresIn: '1h' }
  );
});

after(async () => {
  // Clean up created test documents and users
  await Document.deleteMany({ userId: { $in: [testOwnerId, testOtherOwnerId] } });
  await User.deleteMany({ _id: { $in: [testOwnerId, testOtherOwnerId] } });
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await mongoose.disconnect();
});

describe('1. Classifier & Metadata Extraction Service (UC06)', () => {
  test('correctly classifies Academic document and extracts authority', () => {
    const text = 'Official Student Academic Transcript\nUniversity of Engineering\nGPA: 3.85 Degree Completed.';
    const result = ClassifierService.analyze(text, 'transcript.pdf');
    assert.strictEqual(result.category, 'Academic');
    assert.strictEqual(result.type, 'University Transcript');
    assert.ok(result.author.includes('University'));
  });

  test('correctly classifies Identity document', () => {
    const text = 'REPUBLIC OF UTOPIA\nNational Identity Card\nCNIC: 12345-6789012-3\nCitizen of Utopia';
    const result = ClassifierService.analyze(text, 'cnic_scan.png');
    assert.strictEqual(result.category, 'Identity');
    assert.strictEqual(result.type, 'National Identity Card (CNIC)');

    const passportRes = ClassifierService.analyze(
      'ISLAMIC REPUBLIC OF PAKISTAN\nPASSPORT No. A9823410\nNationality Pakistani',
      'passport_scan.png'
    );
    assert.strictEqual(passportRes.category, 'Identity');
    assert.strictEqual(passportRes.type, 'Passport');
  });

  test('correctly classifies Finance document and detects expiry/date', () => {
    const text = 'ACME Services Ltd\nTax Invoice #4092\nTotal: $450.00\nValid through: 2026-12-31';
    const result = ClassifierService.analyze(text, 'invoice_dec.pdf');
    assert.strictEqual(result.category, 'Finance');
    assert.strictEqual(result.type, 'Tax Invoice');
    assert.ok(result.expiry instanceof Date);
    assert.strictEqual(result.expiry.getFullYear(), 2026);
  });

  test('correctly classifies Driving Licence', () => {
    const text = 'State Driver License\nLicence Number: D-994821\nExpiry: 2028-05-15';
    const result = ClassifierService.analyze(text, 'driving_licence.jpg');
    assert.strictEqual(result.category, 'Licence');
    assert.strictEqual(result.type, 'Driving Licence');
  });

  test('contextually classifies database lab assignments as Academic', () => {
    const text = 'DATABASE SYSTEMS — LAB 9\nMuzammil Iqbal\nBSCS 7B\nTask 1 — Classify the Failure\nTask 2 — Undo and Redo';
    const result = ClassifierService.analyze(text, 'mUZAMMIL i.pdf');
    assert.strictEqual(result.category, 'Academic');
    assert.strictEqual(result.type, 'Academic Lab / Assignment');
  });
});

describe('2. Document Authorization & Privacy Guards', () => {
  test('rejects unauthenticated requests to document endpoints', async () => {
    const res = await fetch(`${baseUrl}/documents`);
    assert.strictEqual(res.status, 401);
  });

  test('rejects Admin users from accessing document endpoints (Owner privacy boundary)', async () => {
    const res = await fetch(`${baseUrl}/documents`, {
      headers: { Authorization: `Bearer ${testAdminToken}` },
    });
    assert.strictEqual(res.status, 403);
  });
});

describe('3. Document Upload Pipeline (UC04, UC05, UC06)', () => {
  test('rejects upload with no file attached', async () => {
    const res = await fetch(`${baseUrl}/documents/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${testOwnerToken}` },
    });
    const data = await res.json();
    assert.strictEqual(res.status, 400);
    assert.strictEqual(data.success, false);
  });

  test('successfully uploads text document and executes OCR + classification', async () => {
    // Create a temporary sample file
    const samplePath = path.resolve(__dirname, 'temp_sample.txt');
    const sampleContent = 'University of Science\nStudent Official Academic Transcript\nGPA: 3.90\nExpiry: 2027-08-30';
    fs.writeFileSync(samplePath, sampleContent);

    // Build multipart/form-data manually or using FormData
    const formData = new FormData();
    const fileBlob = new Blob([sampleContent], { type: 'text/plain' });
    formData.append('file', fileBlob, 'official_transcript.txt');

    const res = await fetch(`${baseUrl}/documents/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${testOwnerToken}` },
      body: formData,
    });

    // Clean up temp file
    if (fs.existsSync(samplePath)) fs.unlinkSync(samplePath);

    const data = await res.json();
    assert.strictEqual(res.status, 201);
    assert.strictEqual(data.success, true);
    assert.ok(data.document);
    assert.strictEqual(data.document.status, 'Ready');
    assert.strictEqual(data.document.category, 'Academic');
    assert.strictEqual(data.document.userId, testOwnerId);
    assert.ok(data.document.text.includes('Academic Transcript'));

    uploadedDocId = data.document._id;
  });
});

describe('4. Document Retrieval & Owner Isolation', () => {
  test('returns document list for authenticated owner', async () => {
    const res = await fetch(`${baseUrl}/documents`, {
      headers: { Authorization: `Bearer ${testOwnerToken}` },
    });
    const data = await res.json();
    assert.strictEqual(res.status, 200);
    assert.strictEqual(data.success, true);
    assert.strictEqual(data.count >= 1, true);
  });

  test('enforces owner isolation: other owner sees empty document list', async () => {
    const res = await fetch(`${baseUrl}/documents`, {
      headers: { Authorization: `Bearer ${testOtherOwnerToken}` },
    });
    const data = await res.json();
    assert.strictEqual(res.status, 200);
    assert.strictEqual(data.count, 0);
  });

  test('retrieves single document by id', async () => {
    const res = await fetch(`${baseUrl}/documents/${uploadedDocId}`, {
      headers: { Authorization: `Bearer ${testOwnerToken}` },
    });
    const data = await res.json();
    assert.strictEqual(res.status, 200);
    assert.strictEqual(data.document._id, uploadedDocId);
  });
});

describe('5. Manual Text Correction & Re-sorting (UC07)', () => {
  test('rejects empty text correction', async () => {
    const res = await fetch(`${baseUrl}/documents/${uploadedDocId}/text`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${testOwnerToken}`,
      },
      body: JSON.stringify({ text: '   ' }),
    });
    const data = await res.json();
    assert.strictEqual(res.status, 400);
    assert.strictEqual(data.success, false);
  });

  test('updates text and re-sorts document category', async () => {
    const newText = 'ACME Services Corporation\nUtility Billing Tax Invoice #1029\nTotal: $120.00\nValid through: 2026-11-20';
    const res = await fetch(`${baseUrl}/documents/${uploadedDocId}/text`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${testOwnerToken}`,
      },
      body: JSON.stringify({ text: newText }),
    });
    const data = await res.json();
    assert.strictEqual(res.status, 200);
    assert.strictEqual(data.success, true);
    assert.strictEqual(data.document.category, 'Finance');
    assert.strictEqual(data.document.type, 'Tax Invoice');
    assert.strictEqual(data.document.status, 'Ready');
  });
});

describe('6. Document Details & Flags Management', () => {
  test('updates metadata details', async () => {
    const res = await fetch(`${baseUrl}/documents/${uploadedDocId}/details`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${testOwnerToken}`,
      },
      body: JSON.stringify({
        name: 'Updated Water Invoice',
        category: 'Finance',
        author: 'City Water Board',
      }),
    });
    const data = await res.json();
    assert.strictEqual(res.status, 200);
    assert.strictEqual(data.document.name, 'Updated Water Invoice');
    assert.strictEqual(data.document.author, 'City Water Board');
  });

  test('toggles favorite and pinned flags', async () => {
    const res = await fetch(`${baseUrl}/documents/${uploadedDocId}/flag`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${testOwnerToken}`,
      },
      body: JSON.stringify({ favorite: true, pinned: true }),
    });
    const data = await res.json();
    assert.strictEqual(res.status, 200);
    assert.strictEqual(data.document.favorite, true);
    assert.strictEqual(data.document.pinned, true);
  });

  test('permanently deletes document (UC29)', async () => {
    const res = await fetch(`${baseUrl}/documents/${uploadedDocId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${testOwnerToken}` },
    });
    const data = await res.json();
    assert.strictEqual(res.status, 200);
    assert.strictEqual(data.success, true);

    // Verify it is gone
    const check = await fetch(`${baseUrl}/documents/${uploadedDocId}`, {
      headers: { Authorization: `Bearer ${testOwnerToken}` },
    });
    assert.strictEqual(check.status, 404);
  });
});
