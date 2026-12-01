// Document Processing Routes (UC04, UC05, UC06, UC07)
const express = require('express');
const router = express.Router();
const upload = require('../middleware/uploadMiddleware');
const { protect, requireRole } = require('../middleware/authMiddleware');
const {
  uploadDocument,
  getDocuments,
  getDocumentById,
  getFile,
  correctText,
  updateDetails,
  updateFlag,
  deletePermanently,
} = require('../controllers/documentController');

// All document operations are private and restricted to Document Owners (preserving privacy boundary)
router.use(protect);
router.use(requireRole('Owner'));

// UC04, UC05, UC06: Upload & process file
router.post('/upload', upload.single('file'), uploadDocument);

// Get list of documents for authenticated owner
router.get('/', getDocuments);

// Get single document
router.get('/:id', getDocumentById);

// Stream original file for preview
router.get('/:id/file', getFile);

// UC07: Correct extracted text manually
router.put('/:id/text', correctText);

// Edit document details
router.put('/:id/details', updateDetails);

// Toggle flags (favorite, pinned, hidden, deleted)
router.patch('/:id/flag', updateFlag);

// Delete permanently
router.delete('/:id', deletePermanently);

module.exports = router;

