// UC01, UC02, UC03: Authentication Routes
const express = require('express');
const router = express.Router();
const {
  register,
  login,
  logout,
  getMe,
  getUsers,
  updateUserStatus,
} = require('../controllers/authController');
const { protect, requireRole } = require('../middleware/authMiddleware');

// UC01: Register Account
router.post('/register', register);

// UC02: Log In
router.post('/login', login);

// UC03: Log Out. protect resolves the token so the controller can revoke it.
router.post('/logout', protect, logout);

// Get currently authenticated user profile
router.get('/me', protect, getMe);

// Admin-only endpoints with role-based access control (UC31, UC32, UC33)
router.get('/users', protect, requireRole('Admin'), getUsers);
router.patch('/users/:id/status', protect, requireRole('Admin'), updateUserStatus);

module.exports = router;
