const mongoose = require('mongoose');

const technicalIssueSchema = new mongoose.Schema({
  service: { type: String, required: true, trim: true, maxlength: 60 },
  type: { type: String, required: true, trim: true, maxlength: 80 },
  detail: { type: String, required: true, trim: true, maxlength: 500 },
  status: { type: String, enum: ['New', 'In Progress', 'Resolved'], default: 'New', index: true },
  note: { type: String, trim: true, maxlength: 500, default: '' },
}, { timestamps: true, autoIndex: false });

technicalIssueSchema.index({ createdAt: -1 });
module.exports = mongoose.models.TechnicalIssue || mongoose.model('TechnicalIssue', technicalIssueSchema);
