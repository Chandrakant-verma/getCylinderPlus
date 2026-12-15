const { Schema, model } = require("mongoose");

const notificationSchema = new Schema({
  _id: String,
  recipientId: { type: Schema.Types.ObjectId, required: true },
  recipientRole: { type: String, enum: ["user", "captain", "admin"], required: true },
  type: { type: String, required: true },
  title: { type: String, required: true },
  message: { type: String, required: true },
  orderId: Schema.Types.ObjectId,
  ticketId: Schema.Types.ObjectId,
  branchId: Schema.Types.ObjectId,
  createdAt: { type: Date, required: true },
  readAt: { type: Date, default: null },
});

notificationSchema.index({ recipientRole: 1, recipientId: 1, createdAt: -1, _id: -1 });
notificationSchema.index({ recipientRole: 1, recipientId: 1, readAt: 1 });

module.exports = model("Notification", notificationSchema);
