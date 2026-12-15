const mongoose = require('mongoose');

const branchSchema = new mongoose.Schema({
  branchName: {
    type: String,
    required: true,
    trim: true,
  },
  branchAddress: {
    type: String,
    required: true,
    trim: true,
  },
  contactNumber: {
    type: String,
    required: true,
    trim: true,
  },
}, {
  timestamps: true,
});

branchSchema.index({ branchName: 1, _id: 1 });
branchSchema.index({ createdAt: -1, _id: -1 });

const Branch = mongoose.model('Branch', branchSchema);

module.exports = Branch;
