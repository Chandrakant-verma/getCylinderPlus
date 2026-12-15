const { createHash } = require("node:crypto");
const { Inventory, InventoryMovement } = require("../models/inventory.models");
const Order = require("../models/order.model");
const Admin = require("../models/admin.model");
const Branch = require("../models/branch.model");
const HttpError = require("./errors");

const counters = { movements: 0, conflicts: 0, recoveryErrors: 0, drained: 0 };
const maximum = 1000000;
const depth = 256;
const writers = new Map();
const validId = (value) => typeof value === "string" && /^[\da-f]{24}$/iu.test(value);
const digest = (input) => createHash("sha256").update(JSON.stringify(input)).digest("hex");

function balance(stock) {
  return { physical: stock.physical, reserved: stock.reserved, available: stock.physical - stock.reserved };
}

function serialize(stock, branch) {
  if (!stock) return { branch, initialized: false, enabled: false, balance: null };
  return { branch, initialized: stock.initialized, enabled: stock.enabled, balance: stock.initialized ? balance(stock) : null,
    threshold: stock.threshold, capacity: stock.capacity ?? null, reconciledAt: stock.reconciledAt, low: stock.low,
    createdAt: stock.createdAt, updatedAt: stock.updatedAt };
}

async function ensure(branch) {
  try {
    return await Inventory.findOneAndUpdate({ _id: branch }, { $setOnInsert: { _id: branch, createdAt: new Date(), updatedAt: new Date() } },
      { upsert: true, returnDocument: "after", timestamps: false }).maxTimeMS(3000).lean();
  } catch (error) {
    if (error.code !== 11000) throw error;
    return Inventory.findById(branch).maxTimeMS(3000).lean();
  }
}

async function withStockWrite(branch, write) {
  const key = String(branch);
  const queue = writers.get(key) ?? { tail: Promise.resolve(), waiting: 0 };
  if (queue.waiting >= 128) throw new HttpError(503, "Inventory is busy. Retry this request.");
  queue.waiting += 1;
  writers.set(key, queue);
  const job = queue.tail.then(write);
  queue.tail = job.catch(() => {});
  try {
    return await job;
  } finally {
    queue.waiting -= 1;
    if (!queue.waiting) writers.delete(key);
  }
}

function mutate(branch, input, rule) {
  return withStockWrite(branch, () => compareAndWrite(branch, input, rule));
}

async function compareAndWrite(branch, input, rule) {
  const signature = digest(input);
  const key = digest([String(branch), input.key]);
  let stock = await ensure(branch);
  for (let attempt = 0; attempt < 50 && stock; attempt += 1) {
    const duplicate = input.ledger && (stock.pending.find(({ _id }) => _id === key)
      ?? await InventoryMovement.findById(key).maxTimeMS(2500).lean());
    if (duplicate) {
      if (duplicate.signature !== signature) throw new HttpError(409, "This inventory request key was already used");
      return { stock, movement: duplicate, result: input.outcome, replay: true };
    }
    const change = await rule(stock);
    if (change.noop) return { stock, result: change.result, replay: true };
    const fields = change.fields;
    const next = { ...stock, ...fields };
    if (![next.physical, next.reserved, next.threshold].every((value) => Number.isInteger(value) && value >= 0 && value <= maximum)
      || next.physical < next.reserved || (next.capacity != null && (next.physical > next.capacity || next.threshold > next.capacity))) {
      throw new HttpError(409, "The change would exceed capacity or leave reservations without stock");
    }
    const after = balance(next);
    const shouldNotify = next.enabled && after.available <= next.threshold;
    fields.low = shouldNotify;
    const movement = change.type ? {
      _id: key, branch, requestKey: input.key, signature, type: change.type, quantity: change.quantity,
      before: balance(stock), after, order: input.order, actor: input.actor, role: input.role,
      reason: input.reason, at: new Date(), lowAlert: shouldNotify && !stock.low,
    } : null;
    if (movement && stock.pending.length >= depth) throw new HttpError(503, "Inventory is catching up. Try again shortly.");
    const updates = { $set: fields, $inc: { version: 1 }, ...(movement ? { $push: { pending: movement } } : {}) };
    const current = await Inventory.findOneAndUpdate({ _id: branch, version: stock.version }, updates,
      { returnDocument: "after" }).maxTimeMS(3000).lean();
    if (current) {
      if (movement) counters.movements += 1;
      return { stock: current, movement, result: change.result };
    }
    counters.conflicts += 1;
    stock = await Inventory.findById(branch).maxTimeMS(3000).lean();
  }
  throw new HttpError(503, "Inventory is busy. Retry this request.");
}

async function decideBooking(order) {
  const input = { key: `reserve:${order.id}`, ledger: true, outcome: "reserved", role: "user",
    actor: String(order.user), order: order.id };
  const result = await mutate(order.branch, input, async (stock) => {
    const known = stock.bookings.find(({ _id }) => String(_id) === order.id);
    if (known) return { noop: true, result: known.outcome };
    const current = await Order.findById(order._id).select("deliveryStatus inventoryManaged").maxTimeMS(2500).lean();
    if (current?.deliveryStatus !== "preparing") return { noop: true, result: current?.inventoryManaged ? "reserved" : "bypass" };
    if (stock.bookings.length >= depth) throw new HttpError(503, "The branch is finalizing other bookings. Try again shortly.");
    const outcome = !stock.enabled ? "bypass" : stock.physical > stock.reserved ? "reserved" : "denied";
    return { result: outcome,
      fields: { bookings: [...stock.bookings, { _id: order._id, outcome, at: new Date() }],
        ...(outcome === "reserved" ? { reserved: stock.reserved + 1 } : {}) },
      ...(outcome === "reserved" ? { type: "reservation", quantity: 1 } : {}),
    };
  });
  return result.result;
}

function clearBooking(order) {
  return withStockWrite(order.branch, () => Inventory.updateOne({ _id: order.branch, "bookings._id": order._id },
    { $pull: { bookings: { _id: order._id } }, $inc: { version: 1 } }, { timestamps: false }).maxTimeMS(3000));
}

async function settle(order) {
  if (!order.inventoryManaged || !order.inventoryPending) return order;
  const physical = Boolean(order.startedAt);
  const cancelled = ["cancelled", "inventoryRejected"].includes(order.deliveryStatus);
  if (!physical && !cancelled) return order;
  const type = physical ? "dispatch" : "release";
  await mutate(order.branch, { key: `${type}:${order.id}`, ledger: true, role: "system", order: order.id }, (stock) => {
    if (stock.reserved <= 0) throw new HttpError(503, "The reservation requires inventory reconciliation");
    return { type, quantity: 1, fields: { reserved: stock.reserved - 1, physical: stock.physical - Number(physical) } };
  });
  const changed = await Order.findOneAndUpdate({ _id: order._id, inventoryPending: true }, {
    $set: { inventoryPending: false, inventoryState: physical ? "dispatched" : "released",
      ...(order.deliveryStatus === "inventoryRejected" ? { inventoryDraftExpiresAt: new Date(Date.now() + 86400000) } : {}) },
  }, { returnDocument: "after", timestamps: false }).maxTimeMS(3000);
  return changed ?? await Order.findById(order._id).maxTimeMS(3000);
}

async function control(branch, options, actor) {
  const { requestKey, type, quantity, threshold, capacity, reason, order } = options;
  const input = { key: type === "return" ? `return:${order}` : `admin:${requestKey}`, ledger: true, role: "admin",
    type, quantity, threshold, capacity, reason, order, actor: String(actor) };
  return mutate(branch, input, async (stock) => {
    const fields = {};
    const amount = quantity ?? 0;
    if (type !== "opening" && !stock.initialized) throw new HttpError(409, "Record opening stock first");
    if (type === "opening" && stock.initialized) throw new HttpError(409, "Opening stock is already recorded");
    if (type === "opening" || type === "reconcile") {
      fields.physical = amount;
      fields.initialized = true;
      fields.reconciledAt = new Date();
    }
    if (type === "receipt" || type === "return" || type === "correction") fields.physical = stock.physical + amount;
    if (type === "enable") {
      if (!stock.reconciledAt || stock.bookings.length || await Order.exists({
        branch, deliveryStatus: { $in: ["pending", "reached"] }, inventoryManaged: { $ne: true },
      }).maxTimeMS(2500)) throw new HttpError(409, "Complete existing unmanaged deliveries and reconcile before enabling");
      if (stock.enabled) throw new HttpError(409, "Inventory enforcement is already enabled");
      fields.enabled = true;
    }
    if (type === "disable") {
      if (!stock.enabled) throw new HttpError(409, "Inventory enforcement is already off");
      if (stock.reserved || stock.bookings.length) throw new HttpError(409, "Finish outstanding reservations before disabling enforcement");
      fields.enabled = false;
    }
    if (threshold !== undefined) fields.threshold = threshold;
    if (capacity !== undefined) fields.capacity = capacity;
    if (type === "return" && !await Order.exists({
      _id: order, branch, deliveryStatus: "cancelled", inventoryState: "dispatched",
    }).maxTimeMS(2500)) throw new HttpError(409, "Only a cancelled and dispatched booking can record a physical return");
    return { type, fields, quantity: ["opening", "reconcile"].includes(type) ? amount - stock.physical : amount };
  });
}

async function publish(io) {
  const stocks = await Inventory.find({ "pending.0": { $exists: true } }).sort({ _id: 1 }).limit(15).maxTimeMS(3000).lean();
  for (const stock of stocks) {
    for (const row of stock.pending.slice(0, 32)) {
      try { await InventoryMovement.updateOne({ _id: row._id }, { $setOnInsert: row }, { upsert: true }); }
      catch (error) { if (error.code !== 11000) throw error; }
      if (row.lowAlert) {
        const [branch, admins] = await Promise.all([
          Branch.findById(row.branch).select("branchName").lean(),
          Admin.find({ $or: [{ intelligenceBranches: { $exists: false } }, { intelligenceBranches: row.branch }] }).select("_id").lean(),
        ]);
        const { publishInbox } = require("./notifications.service");
        await publishInbox(io, { eventId: row._id, type: "INVENTORY_LOW", title: "Branch stock is low",
          message: `${branch?.branchName ?? "Branch"} reached its available-stock threshold.`, at: row.at,
          recipients: admins.map(({ _id }) => ["admin", _id]) });
      }
      await withStockWrite(stock._id, () => Inventory.updateOne({ _id: stock._id, "pending._id": row._id },
        { $pull: { pending: { _id: row._id } }, $inc: { version: 1 } }, { timestamps: false }).maxTimeMS(3000));
      counters.drained += 1;
    }
  }
}

module.exports = { counters, validId, serialize, decideBooking, clearBooking, settle, control, publish };
