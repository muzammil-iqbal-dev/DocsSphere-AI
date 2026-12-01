// Auth middleware to verify JWT tokens
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { getJwtSecret } = require('../config/jwt');

const protect = async (req, res, next) => {
  if (
    !req.headers.authorization ||
    !req.headers.authorization.startsWith('Bearer')
  ) {
    return res.status(401).json({
      success: false,
      message: 'Not authorized, no token provided.',
    });
  }

  let decoded;
  try {
    const token = req.headers.authorization.split(' ')[1];
    decoded = jwt.verify(token, getJwtSecret());
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: 'Not authorized, token failed verification.',
    });
  }

  try {
    const user = await User.findById(decoded.id).maxTimeMS(10000);
    if (!user || decoded.tv !== user.tokenVersion) {
      return res.status(401).json({
        success: false,
        message: 'Session ended. Please log in again.',
      });
    }
    if (user.isSuspended) {
      return res.status(403).json({
        success: false,
        isSuspended: true,
        message:
          'Your account has been suspended by an administrator. Please contact support.',
      });
    }
    req.user = {
      id: user._id.toString(),
      email: user.email,
      role: user.role,
      tv: user.tokenVersion,
    };
    return next();
  } catch (dbError) {
    console.error('[AuthMiddleware DB Error]', dbError.message);
    return res.status(503).json({
      success: false,
      message: 'Database temporarily unavailable. Please retry in a moment.',
    });
  }
};

const requireRole = (...roles) => {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: 'Access denied: insufficient permissions.',
      });
    }
    next();
  };
};

module.exports = { protect, requireRole };
