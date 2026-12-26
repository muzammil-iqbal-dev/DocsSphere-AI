// Document Processing Routes (UC04, UC05, UC06, UC07)
const express = require('express');
const router = express.Router();
const upload = require('../middleware/uploadMiddleware');
const { protect, requireRole } = require('../middleware/authMiddleware');
const {
  uploadDocument,
  getDocuments,
  getDocumentById,
  getDocumentStatus,
  getFile,
  revealDocumentLocation,
  getPageImage,
  editPage,
  reprocessDocument,
  replaceFile,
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
const canvas = require('../services/canvasService');
router.get('/canvas', canvas.handle);
router.patch('/canvas', canvas.handle);

router.get('/:id/pages/:index/image', getPageImage);
router.put('/:id/pages/:index/text', editPage);
router.post('/:id/reprocess', reprocessDocument);
router.put('/:id/replace', upload.single('file'), replaceFile);

// Get single document & lightweight processing status
router.get('/:id/status', getDocumentStatus);
router.get('/:id', getDocumentById);

// Stream original file for preview
router.get('/:id/file', getFile);
router.post('/:id/reveal', revealDocumentLocation);

// UC07: Correct extracted text manually
router.put('/:id/text', correctText);

// Edit document details
router.put('/:id/details', updateDetails);

// Toggle flags (favorite, pinned, hidden, deleted)
router.patch('/:id/flag', updateFlag);

// Delete permanently
router.delete('/:id', deletePermanently);

module.exports = router;

