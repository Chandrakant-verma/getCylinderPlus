const Order = require("../models/order.model");
const maps = require("../services/tracking-map.service");
const HttpError = require("../services/errors");

function validPoint(point) {
  return Number.isFinite(point?.lat) && Math.abs(point.lat) <= 90
    && Number.isFinite(point?.lng) && Math.abs(point.lng) <= 180;
}

async function getTrackingMap(req, res) {
  const { orderId, customer, captain } = req.body;
  if (!validPoint(customer) || (captain !== undefined && captain !== null && !validPoint(captain))) {
    throw new HttpError(400, "Invalid map coordinates");
  }

  const { role, account } = req.session;
  const ownership = role === "user" ? { user: account._id } : { captain: account._id, branch: account.branch };
  const order = await Order.exists({
    ...ownership,
    _id: orderId,
    deliveryStatus: { $in: ["pending", "reached"] },
    paymentStatus: "pending",
  });
  if (!order) throw new HttpError(404, "Active delivery not found");

  const image = await maps.trackingMap({ customer, captain });
  return res.set("Cache-Control", "private, no-store").type("png").send(image);
}

module.exports = { getTrackingMap };
