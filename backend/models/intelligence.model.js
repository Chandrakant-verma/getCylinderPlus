const { Schema, model } = require("mongoose");

const artifact = new Schema({
  owner: { type: Schema.Types.ObjectId, required: true },
  scopeKey: { type: String, required: true },
  kind: { type: String, enum: ["insight", "report"], required: true },
  requestId: { type: String, required: true },
  requestHash: String,
  type: String,
  status: { type: String, enum: ["processing", "ready", "failed"] },
  lease: String,
  leaseUntil: Date,
  filters: Schema.Types.Mixed,
  result: Schema.Types.Mixed,
  expiresAt: { type: Date, expires: 0 },
}, { timestamps: true });
artifact.index({ owner: 1, scopeKey: 1, kind: 1, requestId: 1 }, { unique: true });
artifact.index({ owner: 1, scopeKey: 1, kind: 1, createdAt: -1, _id: -1 });
module.exports = model("IntelligenceArtifact", artifact);
