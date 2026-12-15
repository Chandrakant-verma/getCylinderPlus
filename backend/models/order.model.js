const mongoose = require("mongoose");
const eventSchema = require("./operation-event.schema");

const objectId = mongoose.Schema.Types.ObjectId;
const point = new mongoose.Schema({ lat: Number, lng: Number }, { _id: false });
const trackingSchema = new mongoose.Schema({
  location: point,
  receivedAt: Date,
  expiresAt: Date,
  etaAttemptedAt: Date,
  etaOrigin: point,
  eta: {
    calculatedAt: Date,
    earliestAt: Date,
    latestAt: Date,
  },
}, { _id: false });

const orderSchema = new mongoose.Schema({
  user: { type: objectId, ref: "User", required: true },
  branch: { type: objectId, ref: "Branch", required: true },
  captain: { type: objectId, ref: "Captain" },
  activeBooking: { type: objectId, select: false, index: { unique: true, sparse: true } },
  bookingRequestKey: { type: String, select: false },
  inventoryManaged: Boolean,
  inventoryPending: Boolean,
  inventoryState: { type: String, enum: ["reserved", "dispatched", "released"] },
  inventoryDraftExpiresAt: { type: Date, select: false, expires: 0 },
  totalAmount: { type: Number, required: true },
  shippingAddress: { type: String, required: true },
  deliveryOTP: { type: String, required: true, select: false },
  otpAttempts: { type: Number, select: false },
  otpWindowEnds: { type: Date, select: false },
  paymentStatus: { type: String, enum: ["pending", "paid"], default: "pending" },
  deliveryStatus: { type: String, enum: ["pending", "reached", "delivered", "cancelled", "preparing", "inventoryRejected"], default: "pending" },
  deliveryStage: {
    type: String,
    enum: ["ORDER_PLACED", "ORDER_CONFIRMED", "CAPTAIN_ASSIGNED", "OUT_FOR_DELIVERY", "ARRIVING_SOON", "HANDOVER_VERIFIED", "DELIVERED", "CANCELLED"],
  },
  assignedAt: Date,
  startedAt: Date,
  deliveredAt: Date,
  cancellation: { reason: String, at: Date },
  events: { type: [eventSchema], default: undefined, select: false },
  tracking: { type: trackingSchema, select: false },
  rating: { type: new mongoose.Schema({ score: Number, feedback: String, at: Date }, { _id: false }), select: false },
  razorpayOrderId: String,
  razorpayPaymentId: String,
  paidAt: Date,
  paymentReceipt: { type: new mongoose.Schema({ amountPaise: Number, currency: String, method: String }, { _id: false }), select: false },
  paymentLeaseUntil: { type: Date, select: false },
  paymentLeaseOwner: { type: String, select: false },
}, { timestamps: true });

orderSchema.index({ user: 1, deliveryStatus: 1, createdAt: -1 });
orderSchema.index({ branch: 1, deliveryStatus: 1, paymentStatus: 1 });
orderSchema.index({ branch: 1, paymentStatus: 1, captain: 1, deliveryStatus: 1, createdAt: 1, _id: 1 });
orderSchema.index({ captain: 1, deliveryStatus: 1, paidAt: -1 });
orderSchema.index({ razorpayOrderId: 1 }, { sparse: true });
orderSchema.index({ user: 1, bookingRequestKey: 1 }, { unique: true, partialFilterExpression: { bookingRequestKey: { $type: "string" } } });
orderSchema.index({ "events.pending": 1, _id: 1 }, { partialFilterExpression: { "events.pending": true } });
orderSchema.index({ "tracking.expiresAt": 1 }, { sparse: true });
orderSchema.index({ createdAt: -1, _id: -1 });
orderSchema.index({ user: 1, createdAt: -1, _id: -1 });
orderSchema.index({ branch: 1, createdAt: -1, _id: -1 });
orderSchema.index({ deliveryStatus: 1, createdAt: -1, _id: -1 });
orderSchema.index({ paymentStatus: 1, paidAt: -1 });

orderSchema.index({ branch: 1, paymentStatus: 1, paidAt: 1 });
orderSchema.index({ deliveryStatus: 1, deliveredAt: 1 });
orderSchema.index({ branch: 1, deliveryStatus: 1, deliveredAt: 1 });
orderSchema.index({ assignedAt: 1 });
orderSchema.index({ "rating.at": 1 }, { sparse: true });
orderSchema.index({ "events.type": 1, "events.at": 1 }, { sparse: true });

orderSchema.index({ inventoryPending: 1, updatedAt: 1, _id: 1 }, { partialFilterExpression: { inventoryPending: true } });
orderSchema.index({ deliveryStatus: 1, updatedAt: 1, _id: 1 });

module.exports = mongoose.model("Order", orderSchema);
