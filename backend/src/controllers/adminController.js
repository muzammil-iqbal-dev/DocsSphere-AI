const mongoose = require('mongoose');
const User = require('../models/User');
const Document = require('../models/Document');
const TechnicalIssue = require('../models/TechnicalIssue');
const { getVectorStoreProvider } = require('../providers/vectorStoreProvider');
const { resolveLibreOfficePath } = require('../services/previewService');
const lastServiceCheck = new Map();

function serviceStatus(name, available, detail, responseTimeMs = null) {
  const now = new Date().toISOString();
  const previous = lastServiceCheck.get(name);
  if (available) lastServiceCheck.set(name, now);
  return {
    name,
    status: available ? 'Ready' : 'Unavailable',
    detail,
    responseTimeMs,
    lastKnownAt: available ? now : (previous || null),
  };
}

exports.getOverview = async (_req, res) => {
  try {
    const [accounts, documents, failedProcessing] = await Promise.all([
      User.countDocuments({ role: 'Owner' }),
      Document.countDocuments({}),
      Document.countDocuments({ status: 'Failed' }),
    ]);
    const services = [];
    const mongoStarted = Date.now();
    let mongoReady = false;
    try {
      if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) throw new Error('Database disconnected');
      await mongoose.connection.db.admin().ping();
      mongoReady = true;
    } catch (_) {}
    services.push(serviceStatus('MongoDB', mongoReady, 'Application database connection', mongoReady ? Date.now() - mongoStarted : null));

    try {
      const vectorStarted = Date.now();
      let healthTimer;
      await Promise.race([getVectorStoreProvider().ping(), new Promise((_, reject) => {
        healthTimer = setTimeout(() => reject(new Error('Health check timed out')), 3000);
      })]).finally(() => clearTimeout(healthTimer));
      services.push(serviceStatus('Vector search', true, 'Configured vector store', Date.now() - vectorStarted));
    }
    catch (_) { services.push(serviceStatus('Vector search', false, 'Configured vector store is not responding.')); }

    let ocrReady = false;
    try { require.resolve('tesseract.js'); ocrReady = true; } catch (_) {}
    services.push(serviceStatus('Image OCR', ocrReady, 'Tesseract.js English OCR; Gemini Vision is optional for images.'));
    const aiConfigured = Boolean(process.env.GEMINI_API_KEY);
    const aiCheckedAt = new Date().toISOString();
    if (aiConfigured) lastServiceCheck.set('AI provider', aiCheckedAt);
    services.push({ name: 'AI provider', status: aiConfigured ? 'Configured' : 'Unavailable', detail: aiConfigured ? 'Gemini API key is configured; connectivity is checked when used.' : 'Gemini API key is not configured.', responseTimeMs: null, lastKnownAt: aiConfigured ? aiCheckedAt : (lastServiceCheck.get('AI provider') || null) });
    const libreOffice = Boolean(resolveLibreOfficePath());
    services.push(serviceStatus('Office preview converter', libreOffice, libreOffice ? 'LibreOffice is available for Office previews.' : 'LibreOffice is unavailable; PDF and image previews remain available.'));
    return res.json({ success: true, usage: { accounts, uploads: documents, failedProcessing }, services, checkedAt: new Date().toISOString() });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Could not load administrative overview.' });
  }
};

exports.listIssues = async (_req, res) => {
  try {
    const issues = await TechnicalIssue.find({}).sort({ createdAt: -1 }).limit(100).lean();
    return res.json({ success: true, issues });
  } catch (_) {
    return res.status(500).json({ success: false, message: 'Could not load technical issues.' });
  }
};

exports.updateIssue = async (req, res) => {
  const { status, note = '' } = req.body || {};
  if (!['New', 'In Progress', 'Resolved'].includes(status) || typeof note !== 'string' || note.length > 500) {
    return res.status(400).json({ success: false, message: 'Provide a valid issue status and a note under 500 characters.' });
  }
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ success: false, message: 'Issue not found.' });
  try {
    const issue = await TechnicalIssue.findByIdAndUpdate(req.params.id, { status, note: note.trim() }, { new: true, runValidators: true });
    if (!issue) return res.status(404).json({ success: false, message: 'Issue not found.' });
    return res.json({ success: true, issue });
  } catch (_) {
    return res.status(500).json({ success: false, message: 'Could not save the issue update.' });
  }
};

// @desc    Submit a technical/user issue report (Owner -> visible in Admin Reported Issues)
// @route   POST /api/issues
// @access  Private (Owner)
exports.submitOwnerIssue = async (req, res) => {
  const { service = 'Workspace', type, detail } = req.body || {};
  const cleanService = String(service || 'Workspace').trim().slice(0, 60);
  const cleanType = String(type || '').trim();
  const cleanDetail = String(detail || '').trim();

  if (!cleanType || !cleanDetail) {
    return res.status(400).json({
      success: false,
      message: 'Please provide both an issue title and description.',
    });
  }
  if (cleanType.length > 80 || cleanDetail.length > 500) {
    return res.status(400).json({
      success: false,
      message: 'Issue title must be <= 80 chars and description <= 500 chars.',
    });
  }

  try {
    const reporter = await User.findById(req.user.id).select('fullName email').lean();
    const issue = await TechnicalIssue.create({
      service: cleanService || 'Workspace',
      type: cleanType,
      detail: cleanDetail,
      status: 'New',
      note: `Reported by Owner ID: ${req.user.id}`,
      ...(reporter ? {
        reporterId: req.user.id,
        reporterName: reporter.fullName,
        reporterEmail: reporter.email,
      } : { reporterId: req.user.id }),
    });
    return res.status(201).json({ success: true, issue });
  } catch (_) {
    return res.status(500).json({ success: false, message: 'Could not submit issue report.' });
  }
};
