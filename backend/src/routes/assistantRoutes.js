// Smart Assistant Routes (Owner-only, strict privacy isolation)
const express = require('express');
const router = express.Router();
const { protect, requireRole } = require('../middleware/authMiddleware');
const { ask, askStream, getTrace, findTracesByQuery } = require('../controllers/assistantController');

router.use(protect);
router.use(requireRole('Owner'));

router.post('/ask', ask);
router.post('/ask/stream', askStream);
router.get('/debug/traces', findTracesByQuery);
router.get('/debug/traces/:traceId', getTrace);

module.exports = router;
