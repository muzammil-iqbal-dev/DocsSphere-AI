// Comprehensive Automated Test Suite for 01 Account Module
require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const mongoose = require('mongoose');
const express = require('express');
const http = require('http');
const User = require('../src/models/User');
const authRoutes = require('../src/routes/authRoutes');

let server;
let baseUrl;

before(async () => {
  await mongoose.connect(process.env.MONGODB_URI);

  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRoutes);

  server = http.createServer(app);
  await new Promise((resolve) => {
    server.listen(0, () => {
      const port = server.address().port;
      baseUrl = `http://localhost:${port}/api/auth`;
      resolve();
    });
  });
});

after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await mongoose.disconnect();
});

const post = async (path, body, token) => {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
};

const get = async (path, token) => {
  const headers = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, { headers });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
};

const patch = async (path, body, token) => {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
};

describe('01 Account Module - UC01 Registration', () => {
  const testEmail = `test.reg.${Date.now()}@example.com`;

  test('Rejects registration with missing fields', async () => {
    const res = await post('/register', { fullName: 'Test' });
    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.data.success, false);
  });

  test('Rejects registration with invalid email format', async () => {
    const res = await post('/register', {
      fullName: 'Test User',
      email: 'invalid-email-format',
      password: 'Password123',
      confirmPassword: 'Password123',
    });
    assert.strictEqual(res.status, 400);
    assert.match(res.data.message, /invalid email/i);
  });

  test('Rejects registration with weak password (length < 8 or missing number)', async () => {
    const res = await post('/register', {
      fullName: 'Test User',
      email: 'weakpass@example.com',
      password: 'weak',
      confirmPassword: 'weak',
    });
    assert.strictEqual(res.status, 400);
    assert.match(res.data.message, /too weak/i);
  });

  test('Rejects registration when passwords do not match', async () => {
    const res = await post('/register', {
      fullName: 'Test User',
      email: 'mismatch@example.com',
      password: 'Password123',
      confirmPassword: 'Password999',
    });
    assert.strictEqual(res.status, 400);
    assert.match(res.data.message, /do not match/i);
  });

  test('Successfully registers a new Document Owner account (UC01)', async () => {
    const res = await post('/register', {
      fullName: 'New Owner User',
      email: testEmail,
      password: 'Password123',
      confirmPassword: 'Password123',
    });
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.data.success, true);
    assert.ok(res.data.token, 'Must return JWT token');
    assert.strictEqual(res.data.user.role, 'Owner', 'New registration must have role Owner');
    assert.strictEqual(res.data.user.email, testEmail);
    assert.strictEqual(res.data.user.password, undefined, 'Password must never be exposed');
  });

  test('Rejects duplicate email registration with 409 Conflict (UC01 alt flow)', async () => {
    const res = await post('/register', {
      fullName: 'Duplicate Owner',
      email: testEmail,
      password: 'Password123',
      confirmPassword: 'Password123',
    });
    assert.strictEqual(res.status, 409);
    assert.strictEqual(res.data.alreadyRegistered, true);
  });
});

describe('01 Account Module - UC02 Login & Credential Verification', () => {
  test('Rejects login with missing credentials', async () => {
    const res = await post('/login', { email: 'admin@docsphere.ai' });
    assert.strictEqual(res.status, 400);
  });

  test('Rejects login for non-existent email with 404 and noAccount flag', async () => {
    const res = await post('/login', {
      email: 'nonexistent.user.12345@example.com',
      password: 'Password123',
    });
    assert.strictEqual(res.status, 404);
    assert.strictEqual(res.data.noAccount, true);
  });

  test('Rejects login with incorrect password with 401', async () => {
    const res = await post('/login', {
      email: 'admin@docsphere.ai',
      password: 'WrongPassword999',
    });
    assert.strictEqual(res.status, 401);
    assert.match(res.data.message, /incorrect email or password/i);
  });

  test('Successfully authenticates pre-seeded Admin with verified role (UC02)', async () => {
    const res = await post('/login', {
      email: 'admin@docsphere.ai',
      password: 'Admin@DocSphere2026',
    });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.data.success, true);
    assert.ok(res.data.token, 'Must return JWT');
    assert.strictEqual(res.data.user.role, 'Admin');
    assert.strictEqual(res.data.user.email, 'admin@docsphere.ai');
  });

  test('Successfully authenticates Demo Owner with verified role (UC02)', async () => {
    const res = await post('/login', {
      email: 'demo.owner@docsphere.ai',
      password: 'Owner@DocSphere2026',
    });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.data.success, true);
    assert.ok(res.data.token, 'Must return JWT');
    assert.strictEqual(res.data.user.role, 'Owner');
  });
});

describe('01 Account Module - UC03 Logout & Token Invalidation', () => {
  let userToken;
  let userId;

  before(async () => {
    const res = await post('/login', {
      email: 'demo.owner@docsphere.ai',
      password: 'Owner@DocSphere2026',
    });
    userToken = res.data.token;
    userId = res.data.user.id;
  });

  test('Can access protected endpoint /api/auth/me with active token', async () => {
    const res = await get('/me', userToken);
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.data.user.id, userId);
  });

  test('Successfully logs out and invalidates token server-side (UC03)', async () => {
    const logoutRes = await post('/logout', {}, userToken);
    assert.strictEqual(logoutRes.status, 200);
    assert.strictEqual(logoutRes.data.success, true);

    // Old token should now be rejected because tokenVersion was incremented
    const meRes = await get('/me', userToken);
    assert.strictEqual(meRes.status, 401, 'Logged-out token must be rejected with 401');
    assert.match(meRes.data.message, /session ended/i);
  });
});

describe('01 Account Module - Role-Based Access Control & Admin Policies', () => {
  let adminToken;
  let ownerToken;
  let targetOwnerId;

  before(async () => {
    const adminRes = await post('/login', {
      email: 'admin@docsphere.ai',
      password: 'Admin@DocSphere2026',
    });
    adminToken = adminRes.data.token;

    // Register a fresh owner for suspension tests
    const ownerEmail = `owner.sub.${Date.now()}@example.com`;
    const ownerRes = await post('/register', {
      fullName: 'Target Owner',
      email: ownerEmail,
      password: 'Password123',
      confirmPassword: 'Password123',
    });
    ownerToken = ownerRes.data.token;
    targetOwnerId = ownerRes.data.user.id;
  });

  test('Owner is forbidden (403) from accessing Admin-only endpoint /api/auth/users', async () => {
    const res = await get('/users', ownerToken);
    assert.strictEqual(res.status, 403);
    assert.match(res.data.message, /insufficient permissions/i);
  });

  test('Admin can access /api/auth/users without personal document data', async () => {
    const res = await get('/users', adminToken);
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.data.success, true);
    assert.ok(Array.isArray(res.data.users));
    assert.ok(res.data.users.length > 0);
    // Ensure no document or password fields leak
    for (const u of res.data.users) {
      assert.strictEqual(u.password, undefined);
      assert.strictEqual(u.docs, undefined);
    }
  });

  test('Admin suspends Document Owner account and revokes active token (UC31)', async () => {
    const suspendRes = await patch(`/users/${targetOwnerId}/status`, { isSuspended: true }, adminToken);
    assert.strictEqual(suspendRes.status, 200);
    assert.strictEqual(suspendRes.data.user.isSuspended, true);

    // Attempting to access protected endpoints with owner's active token is rejected
    const meRes = await get('/me', ownerToken);
    assert.ok(meRes.status === 401 || meRes.status === 403, 'Suspended user token must be refused');

    // Attempting to log in as suspended user is blocked with 403 (UC02 alt flow)
    const loginRes = await post('/login', {
      email: suspendRes.data.user.email,
      password: 'Password123',
    });
    assert.strictEqual(loginRes.status, 403);
    assert.strictEqual(loginRes.data.isSuspended, true);
    assert.match(loginRes.data.message, /suspended/i);
  });

  test('Admin reactivates Document Owner account and owner can log in again (UC32)', async () => {
    const reactivateRes = await patch(`/users/${targetOwnerId}/status`, { isSuspended: false }, adminToken);
    assert.strictEqual(reactivateRes.status, 200);
    assert.strictEqual(reactivateRes.data.user.isSuspended, false);

    // Now owner can log in successfully
    const loginRes = await post('/login', {
      email: reactivateRes.data.user.email,
      password: 'Password123',
    });
    assert.strictEqual(loginRes.status, 200);
    assert.strictEqual(loginRes.data.success, true);
    assert.ok(loginRes.data.token);
  });
});

