const express = require('express');
const { protect, requireRole } = require('../middleware/authMiddleware');
const { submitOwnerIssue } = require('../controllers/adminController');

const router = express.Router();
router.use(protect, requireRole('Owner'));
router.post('/', submitOwnerIssue);

module.exports = router;
