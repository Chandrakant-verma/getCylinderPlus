const { Schema, model } = require("mongoose");
const oid = Schema.Types.ObjectId;
const entry = new Schema({
  _id: String, role: String, text: String, at: Date, status: String,
}, { _id: false });
const event = new Schema({ _id: String, audience: String, at: Date }, { _id: false });
const ticket = new Schema({
  user: { type: oid, required: true }, branch: { type: oid, required: true }, order: oid,
  category: String, subject: String, description: String, status: String, priority: String,
  requestId: String, version: { type: Number, default: 0 }, entries: { type: [entry], default: [] },
  outbox: { type: [event], default: [], select: false },
}, { timestamps: true });
ticket.index({ user: 1, requestId: 1 }, { unique: true });
ticket.index({ user: 1, updatedAt: -1, _id: -1 });
ticket.index({ branch: 1, status: 1, updatedAt: -1, _id: -1 });
ticket.index({ status: 1, updatedAt: -1, _id: -1 });
ticket.index({ updatedAt: -1, _id: -1 });
ticket.index({ "outbox.0": 1, _id: 1 }, { partialFilterExpression: { "outbox.0": { $exists: true } } });
module.exports = model("SupportTicket", ticket);
