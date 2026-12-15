const Order = require("../models/order.model");
const { visible } = require("../services/order-visibility");
const HttpError = require("../services/errors");
const { publicHistory } = require("../services/delivery.service");
const { snapshot } = require("../services/live-tracking.service");

function orderScope(req) {
  const { role, account } = req.session;
  if (role === "user") return { user: account._id };
  if (role === "captain") return { captain: account._id, branch: account.branch };
  return {};
}

async function getHistory(req, res) {
  const order = await Order.findOne({ ...orderScope(req), deliveryStatus: visible, _id: req.params.orderId }).select("+events +rating");
  if (!order) throw new HttpError(404, "Order not found");

  const { role } = req.session;
  if (role === "admin") await order.populate("branch", "branchName");
  const delivery = order.toObject();
  delete delivery.events;
  if (role !== "user") delete delivery.rating;
  delete delivery.razorpayOrderId;
  delete delivery.razorpayPaymentId;
  return res.json({ order: delivery, ...publicHistory(order) });
}

async function getTracking(req, res) {
  const order = await Order.findOne({ ...orderScope(req), deliveryStatus: visible, _id: req.params.orderId }).select("+tracking");
  if (!order) throw new HttpError(404, "Order not found");
  return res.json(snapshot(order));
}

module.exports = { getHistory, getTracking };
