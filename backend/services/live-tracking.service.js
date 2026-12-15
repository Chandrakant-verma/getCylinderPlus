const Order = require("../models/order.model");
const maps = require("./maps.service");
const { currentStage, stage, transition } = require("./delivery.service");

const writeIntervalMs = 8000;
const freshness = { live: 20000, recent: 60000, expires: 15 * 60000 };
const etaCadence = { earliest: 60000, maxAge: 180000, retryAfter: 120000, movementMeters: 200 };
const activeStages = [stage.started, stage.soon];

function validPoint(point) {
  return Number.isFinite(point?.lat) && Math.abs(point.lat) <= 90
    && Number.isFinite(point?.lng) && Math.abs(point.lng) <= 180;
}

function distanceMeters(a, b) {
  if (!a || !b) return Infinity;
  const rad = (value) => value * Math.PI / 180;
  const distance = Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(Math.min(1, distance)));
}

function snapshot(order, now = Date.now()) {
  const point = order.tracking;
  if (order.deliveryStatus !== "pending" || !point?.receivedAt || point.expiresAt <= new Date(now)) {
    return { orderId: order._id, freshness: "unavailable", location: null, eta: null };
  }
  const age = Math.max(0, now - point.receivedAt);
  const status = age < freshness.live ? "live" : age < freshness.recent ? "recent" : "stale";
  const eta = status !== "stale" && point.eta?.calculatedAt
    && now - point.eta.calculatedAt < etaCadence.maxAge && point.eta.latestAt > new Date(now)
    ? { calculatedAt: point.eta.calculatedAt, earliestAt: point.eta.earliestAt, latestAt: point.eta.latestAt } : null;
  return { orderId: order._id, freshness: status, location: point.location, receivedAt: point.receivedAt, expiresAt: point.expiresAt, eta };
}

function emitTracking(io, order) {
  io?.to(`user:${order.user}`).to(`captain:${order.captain}`).emit("tracking:updated", snapshot(order));
}

async function refreshEta(io, order, now) {
  const tracking = order.tracking;
  const elapsed = tracking.etaAttemptedAt ? now - tracking.etaAttemptedAt : Infinity;
  if (elapsed < etaCadence.earliest) return;
  const previous = tracking.eta;
  if (!previous?.calculatedAt && elapsed < etaCadence.retryAfter) return;
  if (previous?.calculatedAt && now - previous.calculatedAt < etaCadence.maxAge
    && distanceMeters(tracking.location, tracking.etaOrigin) < etaCadence.movementMeters) return;

  const attempt = new Date(now);
  const active = {
    _id: order._id, captain: order.captain, deliveryStatus: "pending", paymentStatus: "pending",
    deliveryStage: { $in: activeStages },
  };
  const lease = await Order.updateOne({
    ...active, "tracking.etaAttemptedAt": tracking.etaAttemptedAt ?? null,
    "tracking.expiresAt": { $gt: attempt },
  }, { $set: { "tracking.etaAttemptedAt": attempt } }, { timestamps: false });
  if (!lease.modifiedCount) return;

  let route;
  try {
    const { lat, lng } = tracking.location;
    route = await maps.getDeliveryRoute(`${lat},${lng}`, order.shippingAddress);
  } catch {
    // Retain a still-fresh estimate. When it expires the client shows availability without a forecast.
    return;
  }
  const seconds = route.duration_in_traffic?.value ?? route.duration?.value;
  if (!Number.isFinite(seconds) || seconds < 0) return;

  const calculatedAt = new Date();
  const expected = seconds / 60;
  const uncertainty = Math.max(3, expected * 0.2);
  const earliest = Math.max(0, Math.floor((expected - uncertainty) / 5) * 5);
  const latest = Math.ceil((expected + uncertainty) / 5) * 5;
  const eta = {
    calculatedAt,
    earliestAt: new Date(calculatedAt.getTime() + earliest * 60000),
    latestAt: new Date(calculatedAt.getTime() + latest * 60000),
  };
  const updated = await Order.findOneAndUpdate({
    ...active, "tracking.etaAttemptedAt": attempt, "tracking.expiresAt": { $gt: calculatedAt },
  }, {
    $set: { "tracking.eta": eta, "tracking.etaOrigin": tracking.location },
  }, { returnDocument: "after", timestamps: false }).select("+tracking");
  if (!updated) return;

  emitTracking(io, updated);
  if (currentStage(updated) === stage.started && expected <= 8 && route.distance?.value <= 2000) {
    const { changed } = await transition(updated, stage.soon, { role: "system" }, { idempotent: true }).catch((error) => {
      if (error.status === 409) return { changed: false };
      throw error;
    });
    if (changed) {
      const update = { orderId: updated._id, milestone: stage.soon };
      io?.to(`user:${updated.user}`).to(`captain:${updated.captain}`).emit("delivery:updated", update);
    }
  }
}

async function receiveLocation(io, account, orderId, location) {
  if (!validPoint(location) || !account.branch) return false;
  const now = Date.now();
  const owned = {
    _id: orderId, captain: account._id, branch: account.branch, deliveryStatus: "pending", paymentStatus: "pending",
  };
  const order = await Order.findOneAndUpdate({
    ...owned, $and: [
      { $or: [{ deliveryStage: null }, { deliveryStage: { $in: activeStages } }] },
      { $or: [{ "tracking.receivedAt": null }, { "tracking.receivedAt": { $lte: new Date(now - writeIntervalMs) } }] },
    ],
  }, { $set: {
    "tracking.location": { lat: location.lat, lng: location.lng },
    "tracking.receivedAt": new Date(now),
    "tracking.expiresAt": new Date(now + freshness.expires),
  } }, { returnDocument: "after", timestamps: false }).select("+tracking");

  if (!order) return false;
  io?.to(`user:${order.user}`).emit("locaton_update_from_captain_throught_server", {
    orderId: order._id, userId: order.user, locationData: { lat: location.lat, lng: location.lng }, receivedAt: order.tracking.receivedAt,
  });
  emitTracking(io, order);
  if (activeStages.includes(order.deliveryStage)) {
    void refreshEta(io, order, now).catch((error) => console.error("ETA processing unavailable", error.name));
  }
  return true;
}

module.exports = { validPoint, receiveLocation, snapshot, emitTracking };
