const { createHash } = require("node:crypto");
const Notification = require("../models/notification.model");
const Order = require("../models/order.model");
const Cylinder = require("../models/cylinder.model");
const Admin = require("../models/admin.model");
const { stage } = require("./delivery.service");

const workerMetrics = { failures: 0, runs: 0 };

const texts = {
  [stage.placed]: ["Booking placed", "Your cylinder booking was received."],
  [stage.confirmed]: ["Order confirmed", "Your branch and booking price were confirmed."],
  [stage.assigned]: ["Captain assigned", "A captain accepted the delivery."],
  [stage.started]: ["Out for delivery", "The captain is on the way."],
  [stage.soon]: ["Arriving soon", "The captain is nearing the delivery address."],
  [stage.handover]: ["Handover verified", "The delivery code was verified. Checkout is available."],
  [stage.delivered]: ["Delivery complete", "The cylinder delivery is complete."],
  [stage.cancelled]: ["Order cancelled", "The pending booking was cancelled."],
  PAYMENT_SUCCESS: ["Payment confirmed", "The cylinder payment was confirmed."],
  PAYMENT_FAILED: ["Payment needs attention", "A payment attempt failed. Check the current checkout status."],
  PRICE_UPDATED: ["Cylinder price updated", "An administrator updated the published cylinder price."],
};

function publicNotification({ _id, type, title, message, orderId, ticketId, branchId, createdAt, readAt }) {
  return { id: _id, type, title, message, orderId, ticketId, branchId, createdAt, readAt: readAt ?? null };
}

async function recipients(record, event) {
  if (event.type === "PRICE_UPDATED") {
    return (await Admin.find().select("_id").lean()).map(({ _id }) => ["admin", _id]);
  }
  const list = [["user", record.user]];
  if (record.captain && [stage.assigned, stage.handover, stage.delivered, stage.cancelled].includes(event.type)) {
    list.push(["captain", record.captain]);
  }
  if (event.type === stage.cancelled) {
    const admins = await Admin.find().select("_id").lean();
    list.push(...admins.map(({ _id }) => ["admin", _id]));
  }
  return list;
}

async function materialize(io, record, event) {
  const orderId = event.type === "PRICE_UPDATED" ? undefined : record._id;
  const types = event.type === stage.delivered ? ["PAYMENT_SUCCESS", event.type] : [event.type];
  const audience = await recipients(record, event);
  for (const type of types) {
    const [title, message] = texts[type];
    await publishInbox(io, { eventId: event._id, type, title, message, orderId, at: event.at, recipients: audience });
  }
}

async function publishInbox(io, { eventId, type, title, message, orderId, ticketId, branchId, at, recipients: audience }) {
  for (const [recipientRole, recipientId] of audience) {
      if (!recipientId) continue;
      const _id = createHash("sha256").update(`${eventId}:${recipientRole}:${recipientId}:${type}`).digest("hex");
      const notification = { _id, recipientRole, recipientId, type, title, message, orderId, ticketId, branchId, createdAt: at };
      let inserted;
      try {
        const result = await Notification.updateOne({ _id }, { $setOnInsert: notification }, { upsert: true });
        inserted = result.upsertedCount === 1;
      } catch (error) {
        if (error.code !== 11000) throw error;
        // Another worker stored the same recipient event first.
      }
      if (inserted) io?.to(`${recipientRole}:${recipientId}`).emit("notification:changed", publicNotification(notification));
  }
}

async function drainNotifications(io, models = [Order, Cylinder]) {
  for (const Model of models) {
    const records = await Model.find({ "events.pending": true }).sort({ _id: 1 }).limit(25).select("user captain +events").lean();
    for (const record of records) {
      for (const item of record.events.filter(({ pending }) => pending)) {
        await materialize(io, record, item);
        await Model.updateOne({ _id: record._id }, { $set: { "events.$[processed].pending": false } }, {
          arrayFilters: [{ "processed._id": item._id, "processed.pending": true }],
          timestamps: false,
        });
      }
    }
  }
}

function startNotificationWorker(io) {
  let working = false;
  let lastCleanup = 0;
  const run = async () => {
    if (working) return;
    working = true;
    try {
      workerMetrics.runs += 1;
      const tasks = [
        ["delivery", () => drainNotifications(io)],
        ["booking", () => require("./booking-recovery").recoverInventory(io)],
        ["inventory", () => require("./inventory").publish(io)],
        ["support", () => require("./support").publishSupport(io)],
      ];
      if (Date.now() - lastCleanup > 60000) {
        tasks.push(["tracking_cleanup", async () => {
          await Order.updateMany({ "tracking.expiresAt": { $lte: new Date() } }, { $unset: { tracking: 1 } }, { timestamps: false });
          lastCleanup = Date.now();
        }]);
      }
      for (const [job, runTask] of tasks) {
        try {
          await runTask();
        } catch (error) {
          workerMetrics.failures += 1;
          console.error(JSON.stringify({ event: "outbox_retry", job, error: error.name }));
        }
      }
    } finally {
      working = false;
    }
  };
  const timer = setInterval(run, 2000);
  timer.unref();
  return () => clearInterval(timer);
}

module.exports = { drainNotifications, startNotificationWorker, publicNotification, publishInbox, workerMetrics };
