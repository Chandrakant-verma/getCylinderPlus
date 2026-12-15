const { createHash, timingSafeEqual } = require("node:crypto");
const Captain = require("../models/captain.model");
const Order = require("../models/order.model");
const Branch = require("../models/branch.model");
const captainService = require("../services/captain.service");
const { issueToken } = require("../middlewares/auth.middleware");
const { currentStage, stage, transition } = require("../services/delivery.service");
const { notifyBranch, notifyCustomer, notifyDelivery } = require("../socket");
const HttpError = require("../services/errors");

const pending = { deliveryStatus: "pending", paymentStatus: "pending" };
const maxOtpAttempts = 5;
const otpWindowMs = 15 * 60 * 1000;

function hash(value) {
  return createHash("sha256").update(value).digest();
}

async function createCaptain(req, res) {
  const { firstName, lastName, email, password, address, contactNumber, branch, signupCode } = req.body;
  const configuredCode = process.env.CAPTAIN_SIGNUP_CODE;
  if (process.env.NODE_ENV === "production" && !configuredCode) {
    throw new HttpError(503, "Captain registration is unavailable");
  }
  if (configuredCode && !timingSafeEqual(hash(signupCode || ""), hash(configuredCode))) {
    throw new HttpError(403, "Invalid captain registration code");
  }
  if (!await Branch.exists({ _id: branch })) throw new HttpError(400, "Branch not found");
  if (await Captain.exists({ email })) throw new HttpError(409, "Captain already exists");

  const captain = await captainService.createCaptain({
    firstName, lastName, email, password: await Captain.hashPassword(password), address, contactNumber, branch,
  });
  return res.status(201).json({ token: issueToken(captain, "captain"), captain });
}

async function getCaptainProfile(req, res) {
  const branch = await Branch.findById(req.captain.branch).select("branchName");
  return res.json({ captain: { ...req.captain.toJSON(), branchName: branch?.branchName } });
}

async function setAvailability(req, res) {
  const captain = await Captain.findByIdAndUpdate(req.captain._id, {
    $set: { acceptingDeliveries: req.body.acceptingDeliveries },
  }, { returnDocument: "after" });
  return res.json({ acceptingDeliveries: captain.acceptingDeliveries });
}

async function getHistory(req, res) {
  const orders = await Order.find({ captain: req.captain._id, deliveryStatus: "delivered" })
    .sort({ paidAt: -1, createdAt: -1 });
  return res.json({ orders });
}

function accessibleOrders(captain) {
  return {
    branch: captain.branch, deliveryStatus: { $nin: ["preparing", "inventoryRejected"] },
    $or: [{ captain: null }, { captain: captain._id }],
  };
}

async function getAssignedOrders(req, res) {
  const orders = await Order.find({
    ...accessibleOrders(req.captain), deliveryStatus: { $in: ["pending", "reached"] }, paymentStatus: "pending",
  }).sort({ createdAt: 1, _id: 1 });
  return res.json({ orders });
}

async function getOrder(req, res) {
  const order = await Order.findOne({ ...accessibleOrders(req.captain), _id: req.params.orderId });
  if (!order) throw new HttpError(404, "Order not found");
  return res.json({ order });
}

function deliveryActor(captain) {
  return { role: "captain", id: captain._id, branch: captain.branch, available: captain.acceptingDeliveries !== false };
}

async function claimOrder(req, res) {
  const scope = { _id: req.params.orderId, ...accessibleOrders(req.captain), ...pending };
  const existing = await Order.findOne(scope);
  if (!existing) throw new HttpError(409, "This delivery is no longer available");
  if (existing.captain) return res.json({ order: await require("../services/inventory").settle(existing) });

  try {
    const { order } = await transition(existing, stage.assigned, deliveryActor(req.captain), {
      startImmediately: !req.body?.deferStart,
    });
    notifyBranch(req.app.get("io"), order.branch);
    notifyDelivery(req.app.get("io"), order);
    return res.json({ order });
  } catch (error) {
    if (error.status !== 409) throw error;
    const assigned = await Order.findOne({ _id: req.params.orderId, captain: req.captain._id, ...pending });
    if (assigned) return res.json({ order: await require("../services/inventory").settle(assigned) });
    throw error;
  }
}

function captainMilestone(target) {
  return async (req, res) => {
    const existing = await Order.findOne({ _id: req.params.orderId, captain: req.captain._id, branch: req.captain.branch });
    if (!existing) throw new HttpError(404, "Order not found");
    const { order, changed } = await transition(existing, target, deliveryActor(req.captain), { idempotent: true });
    if (changed) notifyDelivery(req.app.get("io"), order);
    return res.json({ order });
  };
}

async function verifyOtp(req, res) {
  const { orderId, otp } = req.body;
  const scope = { _id: orderId, ...accessibleOrders(req.captain) };
  const existing = await Order.findOne(scope);
  if (!existing) throw new HttpError(404, "Order not found");
  if (req.captain.acceptingDeliveries === false && !existing.captain) {
    throw new HttpError(409, "Enable new deliveries before accepting this order");
  }
  if (existing.deliveryStage && ![stage.started, stage.soon].includes(currentStage(existing))) {
    throw new HttpError(409, "Start the delivery before verifying the delivery code");
  }
  if (existing.deliveryStatus !== "pending" || existing.paymentStatus !== "pending") {
    throw new HttpError(409, "Delivery is no longer awaiting OTP verification");
  }

  const now = new Date();
  const windowEnds = new Date(now.getTime() + otpWindowMs);
  const newWindow = { $or: [{ $eq: [{ $type: "$otpWindowEnds" }, "missing"] }, { $lte: ["$otpWindowEnds", now] }] };
  const attempt = await Order.findOneAndUpdate({
    ...scope, ...pending,
    $and: [{ $or: [
      { otpWindowEnds: { $exists: false } },
      { otpWindowEnds: { $lte: now } },
      { otpAttempts: { $lt: maxOtpAttempts } },
    ] }],
  }, [{
    $set: {
      otpAttempts: { $cond: [newWindow, 1, { $add: ["$otpAttempts", 1] }] },
      otpWindowEnds: { $cond: [newWindow, windowEnds, "$otpWindowEnds"] },
    },
  }], { returnDocument: "after", updatePipeline: true }).select("+deliveryOTP");

  if (!attempt) {
    const current = await Order.findOne(scope);
    if (current?.deliveryStatus === "pending" && current.paymentStatus === "pending") {
      res.set("Retry-After", String(otpWindowMs / 1000));
      throw new HttpError(429, "Too many OTP attempts. Try again later.");
    }
    throw new HttpError(409, "This delivery is no longer available");
  }
  if (attempt.deliveryOTP !== otp) throw new HttpError(400, "Invalid OTP");

  const { order } = await transition(attempt, stage.handover, deliveryActor(req.captain));

  const io = req.app.get("io");
  notifyDelivery(io, order);
  notifyCustomer(io, order, "otp_verified");
  notifyCustomer(io, order, "reached");
  notifyBranch(io, order.branch);
  return res.json({ success: true, paymentRequired: true, orderId: order._id, amount: order.totalAmount });
}

async function getBranches(req, res) {
  return res.json({ branches: await Branch.find().sort({ branchName: 1 }) });
}

module.exports = { createCaptain, getCaptainProfile, getAssignedOrders, getOrder, claimOrder, verifyOtp, getBranches, setAvailability, getHistory, captainMilestone };
