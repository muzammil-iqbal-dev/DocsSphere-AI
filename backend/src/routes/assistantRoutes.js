// Smart Assistant Routes (Owner-only, strict privacy isolation)
const express = require('express');
const router = express.Router();
const { protect, requireRole } = require('../middleware/authMiddleware');
const { ask } = require('../controllers/assistantController');

router.use(protect);
router.use(requireRole('Owner'));

router.post('/ask', ask);

module.exports = router;
