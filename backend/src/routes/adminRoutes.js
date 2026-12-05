const express = require('express');
const { protect, requireRole } = require('../middleware/authMiddleware');
const { getOverview, listIssues, updateIssue } = require('../controllers/adminController');

const router = express.Router();
router.use(protect, requireRole('Admin'));
router.get('/overview', getOverview);
router.get('/issues', listIssues);
router.patch('/issues/:id', updateIssue);
module.exports = router;
