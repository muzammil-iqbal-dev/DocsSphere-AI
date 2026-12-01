// Auxiliary Background Tasks Tracking (UC21, UC22, Life Canvas, UC29 cleanup)
const mongoose = require('mongoose');

const auxiliaryTaskSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    docId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Document',
      required: true,
      index: true,
    },
    taskType: {
      type: String,
      enum: [
        'duplicate_check_uc21',
        'contradiction_check_uc22',
        'life_canvas_links',
        'permanent_delete_cleanup_uc29',
      ],
      required: true,
    },
    status: {
      type: String,
      enum: ['Pending', 'Complete', 'Retry Pending', 'Failed'],
      default: 'Pending',
      index: true,
    },
    attempts: {
      type: Number,
      default: 0,
    },
    error: {
      type: String,
      default: null,
    },
  },
  {
    timestamps: true,
    autoIndex: false,
  }
);

auxiliaryTaskSchema.index({ userId: 1, status: 1 });

const AuxiliaryTask = mongoose.models.AuxiliaryTask || mongoose.model('AuxiliaryTask', auxiliaryTaskSchema);

module.exports = AuxiliaryTask;

