const { Schema, model } = require("mongoose");

const oid = Schema.Types.ObjectId;
const balance = new Schema({ physical: Number, reserved: Number, available: Number }, { _id: false });
const movement = new Schema({
  _id: String, branch: oid, requestKey: String, signature: String, type: String, quantity: Number,
  before: balance, after: balance, order: oid, actor: oid, role: String, reason: String, at: Date, lowAlert: Boolean,
});
const stock = new Schema({
  _id: oid, version: { type: Number, default: 0 }, initialized: { type: Boolean, default: false },
  enabled: { type: Boolean, default: false }, physical: { type: Number, default: 0 },
  reserved: { type: Number, default: 0 }, threshold: { type: Number, default: 0 }, capacity: Number,
  reconciledAt: Date, low: { type: Boolean, default: false },
  pending: { type: [movement], default: [] },
  bookings: { type: [{ _id: oid, outcome: String, at: Date }], default: [] },
}, { timestamps: true });
stock.index({ "pending.0": 1, _id: 1 }, { partialFilterExpression: { "pending.0": { $exists: true } } });
stock.index({ "bookings.0": 1, _id: 1 }, { partialFilterExpression: { "bookings.0": { $exists: true } } });
movement.index({ branch: 1, at: -1, _id: -1 });
const Inventory = model("BranchInventory", stock);
const InventoryMovement = model("InventoryMovement", movement);
module.exports = { Inventory, InventoryMovement };
