const { createHmac, randomUUID, timingSafeEqual } = require("node:crypto");
const Order = require("../models/order.model");
const gateway = require("../services/razorpay.service");
const { stage, transition, recordPaymentFailure } = require("../services/delivery.service");
const { notifyPayment } = require("../socket");
const { toPaise } = require("../services/pricing.service");
const HttpError = require("../services/errors");

const payable = { deliveryStatus: "reached", paymentStatus: "pending" };
const leaseMs = 30000;

function validSignature(value, signature, secret) {
  if (!secret || typeof signature !== "string" || !/^[a-f\d]{64}$/i.test(signature)) return false;
  return timingSafeEqual(createHmac("sha256", secret).update(value).digest(), Buffer.from(signature, "hex"));
}

function checkout(order, amount) {
  const key = process.env.RAZORPAY_KEY_ID;
  if (!key) throw new HttpError(503, "Razorpay is not configured");
  return { orderId: order.razorpayOrderId, amount, currency: "INR", key };
}

async function createPaymentOrder(req, res) {
  const order = await Order.findOne({
    ...payable, user: req.user._id,
    ...(req.body?.orderId ? { _id: req.body.orderId } : {}),
  }).sort({ createdAt: -1, _id: -1 });

  if (!order) throw new HttpError(404, "No pending payment found");
  const amount = toPaise(order.totalAmount);
  if (amount === null) throw new HttpError(409, "The order amount needs review");
  if (order.razorpayOrderId) return res.json(checkout(order, amount));

  const now = new Date();
  const owner = randomUUID();
  const leased = await Order.findOneAndUpdate({
    _id: order._id, ...payable, razorpayOrderId: null,
    $or: [{ paymentLeaseUntil: null }, { paymentLeaseUntil: { $lte: now } }],
  }, {
    $set: { paymentLeaseUntil: new Date(now.getTime() + leaseMs), paymentLeaseOwner: owner },
  });

  if (!leased) {
    const current = await Order.findOne({ _id: order._id, ...payable });
    if (current?.razorpayOrderId) return res.json(checkout(current, amount));
    res.set("Retry-After", "2");
    throw new HttpError(409, "Checkout is being prepared. Try again shortly.");
  }

  try {
    const remote = await gateway.createOrder(amount, order.id);
    if (!remote?.id || remote.amount !== amount || remote.currency !== "INR") {
      throw new HttpError(502, "Razorpay returned invalid checkout details");
    }
    const updated = await Order.findOneAndUpdate({
      _id: order._id, ...payable, paymentLeaseOwner: owner,
    }, {
      $set: { razorpayOrderId: remote.id }, $unset: { paymentLeaseUntil: 1, paymentLeaseOwner: 1 },
    }, { returnDocument: "after" });
    if (!updated) throw new HttpError(409, "Checkout changed. Try again.");
    return res.json(checkout(updated, amount));
  } catch (error) {
    await Order.updateOne({ _id: order._id, paymentLeaseOwner: owner }, {
      $unset: { paymentLeaseUntil: 1, paymentLeaseOwner: 1 },
    }).catch(() => { /* An expired lease is recoverable on the next attempt. */ });
    throw error;
  }
}

function alreadyPaid(order, paymentId) {
  return order?.paymentStatus === "paid" && order.deliveryStatus === "delivered" && order.razorpayPaymentId === paymentId;
}

async function finalizePayment(req, order, payment) {
  if (alreadyPaid(order, payment.id)) return;
  if (payment.order_id !== order.razorpayOrderId || payment.amount !== toPaise(order.totalAmount)
    || payment.currency !== "INR" || payment.status !== "captured" || payment.amount_refunded !== 0) {
    throw new HttpError(409, "Captured payment could not be confirmed for this order");
  }

  try {
    const { order: updated } = await transition(order, stage.delivered, { role: "payment", id: req.user?._id }, { verifiedPayment: payment });
    notifyPayment(req.app.get("io"), updated);
  } catch (error) {
    if (error.status === 409 && alreadyPaid(await Order.findById(order._id), payment.id)) return;
    throw error;
  }
}

async function verifyPayment(req, res) {
  const { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = req.body;
  const secret = process.env.RAZORPAY_KEY_SECRET;
  if (!secret) throw new HttpError(503, "Razorpay is not configured");

  const order = await Order.findOne({ user: req.user._id, razorpayOrderId: orderId });
  if (!order) throw new HttpError(404, "Order not found");
  if (!validSignature(`${order.razorpayOrderId}|${paymentId}`, signature, secret)) {
    throw new HttpError(400, "Invalid payment signature");
  }
  if (!alreadyPaid(order, paymentId)) {
    if (order.deliveryStatus !== "reached" || order.paymentStatus !== "pending") {
      throw new HttpError(409, "Order is no longer awaiting this payment");
    }
    const payment = await gateway.getPayment(paymentId);
    if (payment?.id !== paymentId) throw new HttpError(502, "Razorpay returned invalid payment details");
    await finalizePayment(req, order, payment);
  }
  return res.json({ success: true });
}

async function receiveWebhook(req, res) {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) throw new HttpError(503, "Razorpay webhook is not configured");
  if (!Buffer.isBuffer(req.body) || !validSignature(req.body, req.get("x-razorpay-signature"), secret)) {
    throw new HttpError(400, "Invalid webhook signature");
  }
  let event;
  try {
    event = JSON.parse(req.body.toString("utf8"));
  } catch {
    throw new HttpError(400, "Invalid webhook body");
  }
  if (!["payment.captured", "payment.failed"].includes(event?.event)) return res.sendStatus(204);
  const payment = event.payload?.payment?.entity;
  if (event.event === "payment.failed" && !payment?.order_id) return res.sendStatus(204);
  if (typeof payment?.id !== "string" || typeof payment.order_id !== "string") throw new HttpError(400, "Invalid payment event");

  const order = await Order.findOne({ razorpayOrderId: payment.order_id });
  if (order && event.event === "payment.captured") await finalizePayment(req, order, payment);
  if (order && event.event === "payment.failed" && payment.status === "failed"
    && payment.amount === toPaise(order.totalAmount) && payment.currency === "INR") {
    await recordPaymentFailure(order);
  }
  return res.sendStatus(204);
}

module.exports = { createPaymentOrder, verifyPayment, receiveWebhook };
