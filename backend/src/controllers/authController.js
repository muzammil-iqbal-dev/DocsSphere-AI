// UC01, UC02, UC03: Authentication Controller
const User = require('../models/User');
const Document = require('../models/Document');
const jwt = require('jsonwebtoken');
const { getJwtSecret } = require('../config/jwt');

const weakPasswordMessage =
  'Password is too weak. Use at least 8 characters, including a letter and a number.';

const passwordError = (password) => {
  if (
    !password ||
    password.length < 8 ||
    !/[A-Za-z]/.test(password) ||
    !/\d/.test(password)
  ) {
    return weakPasswordMessage;
  }
  return null;
};

// Helper to generate JWT Token. tv is the user's current token version.
const generateToken = (user) => {
  return jwt.sign(
    {
      id: user._id,
      email: user.email,
      role: user.role,
      tv: user.tokenVersion || 0,
    },
    getJwtSecret(),
    { expiresIn: '30d' }
  );
};

// @desc    Register a new Document Owner
// @route   POST /api/auth/register
// @access  Public
// UC01: Register Account
exports.register = async (req, res) => {
  try {
    const { fullName, email, password, confirmPassword } = req.body;

    // UC01 Step 4 & Alternative Flow: Validate input
    if (!fullName || !email || !password || !confirmPassword) {
      return res.status(400).json({
        success: false,
        message: 'Please provide all required fields: name, email, password, and confirm password.',
      });
    }

    const emailRegex = /^\w+([.-]?\w+)*@\w+([.-]?\w+)*(\.\w{2,3})+$/;
    if (!emailRegex.test(email)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid email address format.',
      });
    }

    const weak = passwordError(password);
    if (weak) {
      return res.status(400).json({
        success: false,
        message: weak,
      });
    }

    if (password !== confirmPassword) {
      return res.status(400).json({
        success: false,
        message: 'Passwords do not match.',
      });
    }

    // UC01 Step 5 & Alternative Flow: Check if email is already registered (or suspended)
    const existingUser = await User.findOne({ email: email.toLowerCase() });
    if (existingUser) {
      if (existingUser.isSuspended) {
        return res.status(403).json({
          success: false,
          isSuspended: true,
          message:
            'This account has been suspended by an administrator and cannot register again with this email. Contact an administrator to reactivate it.',
        });
      }
      return res.status(409).json({
        success: false,
        alreadyRegistered: true,
        message: 'This email is already registered. Please log in instead.',
      });
    }

    // UC01 Step 6: Create account with role 'Owner'
    const user = await User.create({
      fullName,
      email: email.toLowerCase(),
      password,
      role: 'Owner',
      isSuspended: false,
    });

    // UC01 Step 7: Log in and return token + user info
    const token = generateToken(user);

    return res.status(201).json({
      success: true,
      message: 'Account registered successfully.',
      token,
      user: {
        id: user._id,
        fullName: user.fullName,
        email: user.email,
        role: user.role,
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || 'Server error during registration.',
    });
  }
};

// @desc    Log in registered Document Owner or Admin
// @route   POST /api/auth/login
// @access  Public
// UC02: Log In
exports.login = async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: 'Please provide both email and password.',
      });
    }

    // UC02 Step 4 & Alternative Flow: Check if user exists
    const user = await User.findOne({ email: email.toLowerCase() }).select('+password');
    if (!user) {
      return res.status(404).json({
        success: false,
        noAccount: true,
        message: 'No account exists for this email. Would you like to sign up?',
      });
    }

    // UC02 Alternative Flow: Check if account is suspended
    if (user.isSuspended) {
      return res.status(403).json({
        success: false,
        isSuspended: true,
        message: 'Your account has been suspended by an administrator. Please contact support.',
      });
    }

    // UC02 Step 4 & Alternative Flow: Validate password
    const isMatch = await user.matchPassword(password);
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: 'Incorrect email or password. Please try again.',
      });
    }

    // UC02 Step 5 & 6: Sign in securely and return role
    const token = generateToken(user);

    return res.status(200).json({
      success: true,
      message: 'Logged in successfully.',
      token,
      user: {
        id: user._id,
        fullName: user.fullName,
        email: user.email,
        role: user.role,
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || 'Server error during login.',
    });
  }
};

// @desc    Log out user
// @route   POST /api/auth/logout
// @access  Private / Public
// UC03: Log Out
exports.logout = async (req, res) => {
  try {
    await User.findByIdAndUpdate(req.user.id, { $inc: { tokenVersion: 1 } });
    return res.status(200).json({
      success: true,
      message: 'Logged out successfully.',
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || 'Server error during logout.',
    });
  }
};

// @desc    Get currently logged in user
// @route   GET /api/auth/me
// @access  Private
exports.getMe = async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found.',
      });
    }
    return res.status(200).json({
      success: true,
      user: {
        id: user._id,
        fullName: user.fullName,
        email: user.email,
        role: user.role,
        isSuspended: user.isSuspended,
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || 'Server error.',
    });
  }
};

// @desc    Get all users (Admin only, UC31/UC32/UC33 management)
// @route   GET /api/auth/users
// @access  Private (Admin)
exports.getUsers = async (req, res) => {
  try {
    const [users, docRows] = await Promise.all([
      User.find({ role: 'Owner' }).select('-password').sort({ createdAt: -1 }),
      Document.find({ deleted: false })
        .select('_id name category status createdAt userId')
        .sort({ createdAt: -1 })
        .lean(),
    ]);
    const documentsByUser = new Map();
    for (const document of docRows) {
      const key = String(document.userId);
      if (!documentsByUser.has(key)) documentsByUser.set(key, []);
      documentsByUser.get(key).push({
        id: document._id,
        name: document.name,
        category: document.category,
        status: document.status,
        createdAt: document.createdAt,
      });
    }

    return res.status(200).json({
      success: true,
      count: users.length,
      users: users.map((u) => ({
        id: u._id,
        fullName: u.fullName,
        email: u.email,
        role: u.role,
        isSuspended: u.isSuspended,
        documentCount: (documentsByUser.get(String(u._id)) || []).length,
        documents: documentsByUser.get(String(u._id)) || [],
        createdAt: u.createdAt,
      })),
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || 'Server error fetching users.',
    });
  }
};

// @desc    Update user suspension status (Admin only, UC31 Suspend / UC32 Reactivate)
// @route   PATCH /api/auth/users/:id/status
// @access  Private (Admin)
exports.updateUserStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { isSuspended } = req.body;

    if (typeof isSuspended !== 'boolean') {
      return res.status(400).json({
        success: false,
        message: 'Please provide isSuspended as a boolean value (true or false).',
      });
    }

    if (id === req.user.id) {
      return res.status(400).json({
        success: false,
        message: 'Administrators cannot alter their own suspension status.',
      });
    }

    const targetUser = await User.findById(id);
    if (!targetUser || targetUser.role !== 'Owner') {
      return res.status(404).json({
        success: false,
        message: 'Target user not found.',
      });
    }

    targetUser.isSuspended = isSuspended;
    // UC31 Step 6: When suspended, invalidate all active tokens for that user
    if (isSuspended) {
      targetUser.tokenVersion = (targetUser.tokenVersion || 0) + 1;
    }
    await targetUser.save();

    return res.status(200).json({
      success: true,
      message: isSuspended
        ? `Account for ${targetUser.email} has been suspended.`
        : `Account for ${targetUser.email} has been reactivated.`,
      user: {
        id: targetUser._id,
        fullName: targetUser.fullName,
        email: targetUser.email,
        role: targetUser.role,
        isSuspended: targetUser.isSuspended,
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || 'Server error updating user status.',
    });
  }
};
