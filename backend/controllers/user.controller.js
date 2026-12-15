const { randomInt } = require("node:crypto");
const Order = require("../models/order.model");
const User = require("../models/user.model");
const Branch = require("../models/branch.model");
const maps = require("../services/maps.service");
const { getCylinder, toPaise } = require("../services/pricing.service");
const HttpError = require("../services/errors");
const { issueToken, revokeSession } = require("../middlewares/auth.middleware");
const { stage, transition } = require("../services/delivery.service");
const { visible, completeBooking } = require("../services/booking-recovery");
const { notifyBranch, notifyDelivery, accountRoom } = require("../socket");

const activeStatus = { $in: ["pending", "reached", "preparing"] };

async function registerUser(req, res) {
  const { firstName, lastName, email, password, address, contactNumber } = req.body;
  if (await User.exists({ email })) throw new HttpError(409, "User already exists");
  const branch = await maps.getNearestBranch(address, await Branch.find().sort({ _id: 1 }));
  const user = await User.create({
    name: { firstName, lastName }, email, password: await User.hashPassword(password),
    address, contactNumber, branch: branch._id,
  });
  return res.status(201).json({ message: "Registration successful!", token: issueToken(user, "user"), user });
}

async function getUserProfile(req, res) {
  const branch = await Branch.findById(req.user.branch).select("branchName");
  return res.json({ ...req.user.toJSON(), branchName: branch?.branchName });
}

async function getPrice(req, res) {
  const cylinder = await getCylinder();
  if (toPaise(cylinder?.price) === null) throw new HttpError(404, "Cylinder price is unavailable");
  return res.json({ price: cylinder.price });
}

function bookingResponse(res, order, replay = false) {
  const payload = order.toObject();
  delete payload.activeBooking;
  delete payload.bookingRequestKey;
  delete payload.inventoryDraftExpiresAt;
  delete payload.events;
  if (payload.deliveryStatus !== "pending") delete payload.deliveryOTP;
  return res.status(replay ? 200 : 201).json({ message: "Order placed successfully", order: payload });
}

async function createBooking(req, res, shippingAddress) {
  const user = req.user;
  const bookingRequestKey = req.get("Idempotency-Key");
  const prior = () => Order.findOne({ user: user._id, bookingRequestKey }).select("+deliveryOTP");
  const replay = bookingRequestKey && await prior();
  if (replay) return bookingResponse(res, await completeBooking(replay, req.app.get("io")), true);
  if (await Order.exists({ user: user._id, deliveryStatus: activeStatus })) {
    const duplicate = bookingRequestKey && await prior();
    if (duplicate) return bookingResponse(res, await completeBooking(duplicate, req.app.get("io")), true);
    throw new HttpError(409, "You already have an active order");
  }
  const cylinder = await getCylinder();
  const price = toPaise(cylinder?.price);
  if (price === null) throw new HttpError(409, "Cylinder price is unavailable");
  const branch = shippingAddress === user.address
    ? await Branch.findById(user.branch)
    : await maps.getNearestBranch(shippingAddress, await Branch.find().sort({ _id: 1 }));
  if (!branch) throw new HttpError(409, "No branch is available for this account");

  let order;
  try {
    order = await Order.create({
      user: user._id, totalAmount: price / 100, shippingAddress,
      deliveryStatus: "preparing", paymentStatus: "pending", branch: branch._id,
      deliveryOTP: String(randomInt(100000, 1000000)), activeBooking: user._id,
      bookingRequestKey,
    });
  } catch (error) {
    const duplicate = error.code === 11000 && bookingRequestKey && await prior();
    if (duplicate) return bookingResponse(res, await completeBooking(duplicate, req.app.get("io")), true);
    throw error;
  }

  return bookingResponse(res, await completeBooking(order, req.app.get("io")));
}

function makeOrder(req, res) {
  return createBooking(req, res, req.body?.shippingAddress ?? req.user.address);
}

async function reorder(req, res) {
  const original = await Order.findOne({ _id: req.params.orderId, user: req.user._id, deliveryStatus: visible });
  if (!original) throw new HttpError(404, "Order not found");
  if (!["cancelled", "delivered"].includes(original.deliveryStatus)) throw new HttpError(409, "Complete or cancel this booking before reordering");
  return createBooking(req, res, req.user.address);
}

async function rateOrder(req, res) {
  const scope = { _id: req.params.orderId, user: req.user._id };
  const rating = { score: req.body.score, feedback: req.body.feedback, at: new Date() };
  const saved = await Order.findOneAndUpdate({ ...scope, deliveryStatus: "delivered", rating: null }, {
    $set: { rating },
  });
  if (!saved) {
    if (!await Order.exists(scope)) throw new HttpError(404, "Order not found");
    throw new HttpError(409, "Only delivered orders can be rated once");
  }
  return res.status(201).json({ rating });
}

async function getUserOrders(req, res) {
  const orders = await Order.find({ user: req.user._id, deliveryStatus: visible }).select("+deliveryOTP").sort({ createdAt: -1, _id: -1 });
  return res.json({ orders: orders.map((order) => {
    const data = order.toObject();
    if (data.deliveryStatus !== "pending") delete data.deliveryOTP;
    return data;
  }) });
}

async function getCurrentOrder(req, res) {
  const query = { user: req.user._id, paymentStatus: "pending" };
  const order = await Order.findOne({ ...query, deliveryStatus: "reached" }).sort({ createdAt: -1, _id: -1 })
    || await Order.findOne({ ...query, deliveryStatus: "pending" }).sort({ createdAt: -1, _id: -1 }).select("+deliveryOTP");
  return res.json({ order });
}

async function cancelOrder(req, res) {
  const existing = await Order.findOne({ _id: req.params.orderId, user: req.user._id, deliveryStatus: visible });
  if (!existing) throw new HttpError(404, "Order not found");
  const { order, changed } = await transition(existing, stage.cancelled, { role: "user", id: req.user._id }, {
    reason: req.body?.reason, idempotent: true,
  });
  if (changed) {
    notifyBranch(req.app.get("io"), order.branch);
    notifyDelivery(req.app.get("io"), order);
  }
  return res.json({ message: changed ? "Order cancelled successfully" : "Order already cancelled", order });
}

async function getOtp(req, res) {
  const order = await Order.findOne({
    user: req.user._id, deliveryStatus: "pending", paymentStatus: "pending",
    ...(req.query.orderId ? { _id: req.query.orderId } : {}),
  }).select("+deliveryOTP").sort({ createdAt: -1, _id: -1 });
  if (!order) throw new HttpError(404, "Pending order not found");
  return res.json(order.deliveryOTP);
}

async function deleteUser(req, res) {
  if (await Order.exists({ user: req.user._id, deliveryStatus: activeStatus })) {
    throw new HttpError(409, "Resolve your active orders before deleting your account");
  }
  await require("../services/assistant/conversations").removeForOwner(req.user._id);
  await User.deleteOne({ _id: req.user._id });
  await revokeSession(req);
  req.app.get("io")?.in(accountRoom("user", req.user.id)).disconnectSockets(true);
  res.clearCookie("token");
  return res.json({ message: "Account deleted" });
}

module.exports = {
  registerUser, getUserProfile, getPrice, makeOrder, getUserOrders, getCurrentOrder, cancelOrder, getOtp, deleteUser, reorder, rateOrder,
};
