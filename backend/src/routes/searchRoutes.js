// Search & AI Assistant Routes (UC08, UC12, UC13)
const express = require('express');
const router = express.Router();
const { protect, requireRole } = require('../middleware/authMiddleware');
const {
  searchDocuments,
  askAssistant,
  reindexDocument,
} = require('../controllers/searchController');

// All search endpoints are private to Document Owners preserving Document Privacy
router.use(protect);
router.use(requireRole('Owner'));

// UC12: Natural Language Smart Search
router.post('/', searchDocuments);

// UC13: AI Assistant Question Answering with Citations
router.post('/ask', askAssistant);

// UC08: Prepare & Re-index Document
router.post('/reindex/:id', reindexDocument);

module.exports = router;
