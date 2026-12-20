// Smart Assistant Routes (Owner-only, strict privacy isolation)
const express = require('express');
const router = express.Router();
const { protect, requireRole } = require('../middleware/authMiddleware');
const { ask, askStream } = require('../controllers/assistantController');

router.use(protect);
router.use(requireRole('Owner'));

router.post('/ask', ask);
router.post('/ask/stream', askStream);

module.exports = router;
