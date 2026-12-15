const { randomUUID } = require("node:crypto");
const Order = require("../models/order.model");
const HttpError = require("./errors");

const stage = Object.freeze({
  placed: "ORDER_PLACED", confirmed: "ORDER_CONFIRMED", assigned: "CAPTAIN_ASSIGNED",
  started: "OUT_FOR_DELIVERY", soon: "ARRIVING_SOON", handover: "HANDOVER_VERIFIED",
  delivered: "DELIVERED", cancelled: "CANCELLED",
});

const customerReasons = ["changed_mind", "delivery_delay", "incorrect_details", "other"];
const visibleText = Object.freeze({
  [stage.placed]: "You placed an LPG cylinder booking.",
  [stage.confirmed]: "Your branch and booking price were confirmed.",
  [stage.assigned]: "A captain accepted your delivery.",
  [stage.started]: "Your captain started the delivery.",
  [stage.soon]: "Your captain is nearing the delivery address.",
  [stage.handover]: "The delivery code was verified. Payment is available.",
  [stage.delivered]: "Payment was confirmed and the delivery is complete.",
  [stage.cancelled]: "The booking was cancelled.",
  PAYMENT_FAILED: "Your payment attempt failed. You can retry checkout.",
  PAYMENT_VERIFIED: "The captured payment matched the order and amount.",
  PRICE_UPDATED: "The published cylinder price changed.",
});

const policies = {
  [stage.assigned]: { from: [stage.placed, stage.confirmed], actors: ["captain"] },
  [stage.started]: { from: [stage.assigned], actors: ["captain"] },
  [stage.soon]: { from: [stage.started], actors: ["captain", "system"] },
  [stage.handover]: { from: [stage.started, stage.soon], actors: ["captain"], deliveryStatus: "reached" },
  [stage.delivered]: { from: [stage.handover], actors: ["payment"], deliveryStatus: "delivered" },
  [stage.cancelled]: { from: [stage.placed, stage.confirmed, stage.assigned, stage.started, stage.soon], actors: ["user"], deliveryStatus: "cancelled" },
};

function currentStage(order) {
  if (order.deliveryStatus === "cancelled") return stage.cancelled;
  if (order.deliveryStatus === "delivered") return stage.delivered;
  if (order.deliveryStatus === "reached") return stage.handover;
  return order.deliveryStage ?? (order.captain ? stage.assigned : stage.placed);
}

function event(type, actor, { previousStatus, newStatus, at = new Date(), ...details } = {}) {
  return {
    _id: randomUUID(), type, previousStatus, newStatus, at, actorRole: actor.role, actorId: actor.id,
    description: visibleText[type], pending: true, ...details,
  };
}

function bookingHistory(user) {
  const at = new Date();
  return {
    createdAt: at,
    deliveryStage: stage.confirmed,
    events: [
      event(stage.placed, { role: "user", id: user }, { newStatus: stage.placed, at }),
      event(stage.confirmed, { role: "system" }, { previousStatus: stage.placed, newStatus: stage.confirmed, at }),
    ],
  };
}

function ownsTransition(order, actor, target) {
  if (actor.role === "user") return String(order.user) === String(actor.id);
  if (actor.role !== "captain") return true;
  if (!actor.branch || String(order.branch) !== String(actor.branch)) return false;
  if (target === stage.assigned) return !order.captain || String(order.captain) === String(actor.id);
  if (target === stage.handover && !order.deliveryStage && !order.captain) return actor.available;
  return String(order.captain) === String(actor.id);
}

async function transition(order, target, actor, options = {}) {
  const from = currentStage(order);
  if (["preparing", "inventoryRejected"].includes(order.deliveryStatus)) throw new HttpError(409, "The booking is unavailable");
  const policy = policies[target];
  if (!policy?.actors.includes(actor.role) || !ownsTransition(order, actor, target)) {
    throw new HttpError(403, "This delivery action is unavailable to your account");
  }
  const settle = () => require("./inventory").settle(order);
  if (target === from && options.idempotent) return { order: await settle(), changed: false };

  const legacyHandover = target === stage.handover && !order.deliveryStage && order.deliveryStatus === "pending";
  if ((!policy.from.includes(from) && !legacyHandover) || order.paymentStatus !== "pending") {
    throw new HttpError(409, "This delivery action is unavailable at the current milestone");
  }

  const at = new Date();
  const events = [event(target, actor, {
    previousStatus: from, newStatus: target, at,
    ...(target === stage.cancelled && options.reason ? { reason: options.reason } : {}),
  })];
  const set = { deliveryStage: target, ...(policy.deliveryStatus ? { deliveryStatus: policy.deliveryStatus } : {}) };
  const unset = {};

  if (target === stage.assigned) {
    if (!actor.available) throw new HttpError(409, "Enable new deliveries before accepting this order");
    set.captain = actor.id;
    set.assignedAt = at;
    if (options.startImmediately) {
      set.startedAt = at;
      set.deliveryStage = stage.started;
      events.push(event(stage.started, actor, { previousStatus: target, newStatus: stage.started, at }));
    }
  }
  if (target === stage.started) set.startedAt = at;
  if (order.inventoryManaged && (set.startedAt || (target === stage.cancelled && order.inventoryState === "reserved"))) set.inventoryPending = true;
  if (target === stage.handover) {
    if (order.inventoryManaged && order.inventoryState !== "dispatched") throw new HttpError(409, "The physical dispatch is being reconciled");
    set.captain = actor.id;
    Object.assign(unset, { tracking: 1, otpAttempts: 1, otpWindowEnds: 1 });
  }
  if (target === stage.cancelled) {
    set.cancellation = { reason: options.reason, at };
    Object.assign(unset, { tracking: 1, activeBooking: 1 });
  }
  if (target === stage.delivered) {
    const payment = options.verifiedPayment;
    if (!payment?.id || !payment.order_id) throw new HttpError(409, "Verified captured payment is required");
    events.unshift(event("PAYMENT_VERIFIED", actor, { at, pending: false }));
    Object.assign(set, { paymentStatus: "paid", razorpayPaymentId: payment.id, paidAt: at, deliveredAt: at,
      paymentReceipt: { amountPaise: payment.amount, currency: "INR", method: ["upi", "card", "netbanking", "wallet", "emi", "paylater", "cardless_emi"].includes(payment.method) ? payment.method : undefined },
    });
    Object.assign(unset, { tracking: 1, activeBooking: 1 });
  }

  const saved = await Order.findOneAndUpdate({
    _id: order._id,
    deliveryStage: order.deliveryStage ?? null,
    deliveryStatus: order.deliveryStatus,
    paymentStatus: "pending",
    captain: order.captain ?? null,
    ...(options.verifiedPayment ? { razorpayOrderId: options.verifiedPayment.order_id } : {}),
  }, {
    $set: set,
    ...(Object.keys(unset).length ? { $unset: unset } : {}),
    $push: { events: { $each: events } },
  }, { returnDocument: "after" });

  if (saved) return { order: await require("./inventory").settle(saved), changed: true };
  if (options.idempotent) {
    const fresh = await Order.findById(order._id);
    if (fresh && currentStage(fresh) === target && ownsTransition(fresh, actor, target)) return { order: await require("./inventory").settle(fresh), changed: false };
  }
  throw new HttpError(409, "The delivery changed. Refresh and try again.");
}

async function recordPaymentFailure(order) {
  const at = new Date();
  return Order.updateOne({
    _id: order._id, deliveryStatus: "reached", paymentStatus: "pending", "events.type": { $ne: "PAYMENT_FAILED" },
  }, {
    $push: { events: event("PAYMENT_FAILED", { role: "payment" }, { at }) },
  }, { timestamps: false });
}

function publicHistory(order) {
  const milestones = (order.events ?? []).filter((record) => record.newStatus).map((record) => ({
    id: record._id, orderId: order._id, type: record.type, previousStatus: record.previousStatus,
    newStatus: record.newStatus, at: record.at, description: record.description, actorRole: record.actorRole,
    ...(record.reason ? { reason: record.reason } : {}),
  }));
  if (order.createdAt && !milestones.some(({ type }) => type === stage.placed)) {
    milestones.unshift({
      id: "legacy-placed", orderId: order._id, type: stage.placed, newStatus: stage.placed,
      at: order.createdAt, description: visibleText[stage.placed],
    });
  }
  if (order.deliveryStatus === "delivered" && order.paymentStatus === "paid" && order.paidAt
    && !milestones.some(({ type }) => type === stage.delivered)) {
    milestones.push({
      id: "legacy-delivered", orderId: order._id, type: stage.delivered, newStatus: stage.delivered,
      at: order.paidAt, description: visibleText[stage.delivered],
    });
  }
  return { milestone: currentStage(order), events: milestones, lastUpdatedAt: milestones.at(-1)?.at ?? null };
}

module.exports = { stage, customerReasons, currentStage, event, bookingHistory, transition, publicHistory, recordPaymentFailure };
