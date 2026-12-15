const { Schema } = require("mongoose");

module.exports = new Schema({
  _id: { type: String, required: true },
  type: { type: String, required: true },
  previousStatus: String,
  newStatus: String,
  at: { type: Date, required: true },
  actorRole: { type: String, required: true },
  actorId: Schema.Types.ObjectId,
  description: String,
  reason: String,
  previousPrice: String,
  price: String,
  pending: Boolean,
}, { _id: false });
