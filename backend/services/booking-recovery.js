const Order = require("../models/order.model");
const User = require("../models/user.model");
const { Inventory } = require("../models/inventory.models");
const { bookingHistory } = require("./delivery.service");
const inventory = require("./inventory");
const HttpError = require("./errors");
const { notifyBranch, notifyDelivery } = require("../socket");

const { hiddenStatuses, visible } = require("./order-visibility");

async function completeBooking(order, io) {
  if (order.deliveryStatus === "inventoryRejected") throw new HttpError(409, "No sellable stock is available at your branch");
  if (order.deliveryStatus !== "preparing") return order;
  const outcome = await inventory.decideBooking(order);
  if (outcome === "denied" || !await User.exists({ _id: order.user }).maxTimeMS(2500)) {
    const changed = await Order.findOneAndUpdate({ _id: order._id, deliveryStatus: "preparing" }, {
      $set: { deliveryStatus: "inventoryRejected", inventoryManaged: outcome === "reserved",
        inventoryPending: outcome === "reserved", ...(outcome !== "reserved" ? { inventoryDraftExpiresAt: new Date(Date.now() + 86400000) } : {}) },
      $unset: { activeBooking: 1 },
    }, { returnDocument: "after" }).maxTimeMS(3000);
    if (!changed) return completeBooking(await load(order._id), io);
    if (changed.inventoryPending) await inventory.settle(changed);
    await inventory.clearBooking(order);
    throw new HttpError(outcome === "denied" ? 409 : 401, outcome === "denied" ? "No sellable stock is available at your branch" : "Unauthorized");
  }
  const saved = await Order.findOneAndUpdate({ _id: order._id, deliveryStatus: "preparing" }, {
    $set: { ...bookingHistory(order.user), deliveryStatus: "pending", inventoryManaged: outcome === "reserved",
      ...(outcome === "reserved" ? { inventoryState: "reserved" } : {}) },
  }, { returnDocument: "after", timestamps: false }).select("+deliveryOTP").maxTimeMS(3200);
  if (!saved) return completeBooking(await load(order._id), io);
  await inventory.clearBooking(order).catch(() => { inventory.counters.recoveryErrors += 1; });
  notifyBranch(io, saved.branch);
  notifyDelivery(io, saved);
  return saved;
}

async function load(id) {
  const current = await Order.findById(id).select("+deliveryOTP").maxTimeMS(3000);
  if (!current) throw new HttpError(409, "This booking attempt expired. Start a new booking.");
  return current;
}

async function recoverInventory(io) {
  const preparing = await Order.find({ deliveryStatus: "preparing" }).sort({ updatedAt: 1, _id: 1 }).limit(25).maxTimeMS(3200);
  for (const order of preparing) {
    try { await completeBooking(order, io); }
    catch (error) {
      if (error.status >= 500 || !error.status) {
        inventory.counters.recoveryErrors += 1;
        await Order.updateOne({ _id: order._id, deliveryStatus: "preparing" }, { $set: { updatedAt: new Date() } }, { timestamps: false }).catch(() => {});
      }
    }
  }
  const transfers = await Order.find({ inventoryPending: true }).sort({ updatedAt: 1, _id: 1 }).limit(25).maxTimeMS(3200);
  for (const order of transfers) {
    try { await inventory.settle(order); }
    catch { inventory.counters.recoveryErrors += 1; }
  }
  const stocks = await Inventory.find({ "bookings.0": { $exists: true } }).limit(25).select("bookings").lean().maxTimeMS(3200);
  for (const stock of stocks) {
    const active = await Order.find({ _id: { $in: stock.bookings.map(({ _id }) => _id) }, deliveryStatus: "preparing" }).select("_id").lean();
    const pending = new Set(active.map(({ _id }) => String(_id)));
    for (const { _id } of stock.bookings) if (!pending.has(String(_id))) await inventory.clearBooking({ _id, branch: stock._id });
  }
}

module.exports = { hiddenStatuses, visible, completeBooking, recoverInventory };
