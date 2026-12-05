const TechnicalIssue = require('../models/TechnicalIssue');

async function reportTechnicalIssue(service, type, detail) {
  try {
    await TechnicalIssue.create({ service, type, detail: String(detail || 'Operation failed').slice(0, 500) });
  } catch (error) {
    console.warn('[AdminTelemetry] Could not record issue:', error.message);
  }
}

module.exports = { reportTechnicalIssue };
