const { Types } = require("mongoose");
const HttpError = require("./errors");
const Order = require("../models/order.model");
const { visible, hiddenStatuses } = require("./order-visibility");

const localDayMs = 86400000;
const statuses = new Set(["pending", "active", "reached", "delivered", "cancelled", "unknown", "awaiting-handover"]);
const sortNames = ["newest", "oldest", "name"];

function input(value, name, max = 80) {
  if (value === undefined) return "";
  if (typeof value !== "string" || value.length > max) throw new HttpError(400, `Invalid ${name}`);
  return value.trim();
}

function number(value, name, fallback, max) {
  const text = input(value, name, 5);
  if (!text) return fallback;
  if (!/^\d+$/.test(text) || Number(text) < 1 || Number(text) > max) throw new HttpError(400, `Invalid ${name}`);
  return Number(text);
}

function day(value, name) {
  if (!value) return null;
  const date = new Date(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 10) !== value) {
    throw new HttpError(400, `Invalid ${name}`);
  }
  return new Date(`${value}T00:00:00+05:30`);
}

function dateRange(query) {
  const from = day(input(query.from, "start date", 10), "start date");
  const through = day(input(query.through, "end date", 10), "end date");
  if (from && through && from > through) throw new HttpError(400, "Start date must be on or before the end date");
  if (!from && !through) return null;
  return { ...(from ? { $gte: from } : {}), ...(through ? { $lt: new Date(through.valueOf() + localDayMs) } : {}) };
}

function options(query) {
  const page = number(query.page, "page", 1, 1000);
  const limit = number(query.pageSize, "page size", 12, 50);
  const search = input(query.search, "search").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const branch = input(query.branch, "branch", 24);
  const status = input(query.status, "delivery status", 24);
  const payment = input(query.payment, "payment status", 12);
  const sort = input(query.sort, "sort", 12) || "newest";
  if (branch && !Types.ObjectId.isValid(branch)) throw new HttpError(400, "Invalid branch");
  if (status && !statuses.has(status)) throw new HttpError(400, "Invalid delivery status");
  if (payment && !["paid", "pending"].includes(payment)) throw new HttpError(400, "Invalid payment status");
  if (!sortNames.includes(sort)) throw new HttpError(400, "Invalid sort");
  return {
    page, limit, skip: (page - 1) * limit, search, sort, status, payment, range: dateRange(query),
    branch: branch ? new Types.ObjectId(branch) : null,
  };
}

function pageResult(records, total, { page, limit }) {
  return { records, pagination: { page, pageSize: limit, total, pages: Math.min(1000, Math.ceil(total / limit)) } };
}

function orderFilter(opts, base) {
  const filter = { deliveryStatus: visible, ...base };
  if (opts.branch) filter.branch = opts.branch;
  if (opts.range) filter.createdAt = opts.range;
  if (opts.payment) filter.paymentStatus = opts.payment;
  if (["pending", "active", "awaiting-handover"].includes(opts.status)) filter.deliveryStatus = "pending";
  else if (opts.status === "unknown") filter.deliveryStatus = { $nin: ["pending", "reached", "delivered", "cancelled", ...hiddenStatuses] };
  else if (opts.status) filter.deliveryStatus = opts.status;
  if (opts.status === "pending") filter.captain = null;
  if (opts.status === "active") filter.captain = { $exists: true, $ne: null };
  return filter;
}

const orderProjection = { deliveryOTP: 0, tracking: 0, events: 0, rating: 0, activeBooking: 0, bookingRequestKey: 0,
  razorpayOrderId: 0, razorpayPaymentId: 0, paymentReceipt: 0, paymentLeaseUntil: 0, paymentLeaseOwner: 0, otpAttempts: 0, otpWindowEnds: 0 };

async function listOrders(query, { owner, captain } = {}) {
  const opts = options(query);
  const filter = orderFilter(opts, owner ? { user: owner } : {});
  if (captain) Object.assign(filter, { captain, deliveryStatus: "delivered" });
  const showAccounts = !owner && !captain;
  const direction = opts.sort === "oldest" ? 1 : -1;
  const defaultSort = { createdAt: direction, _id: direction };

  if (!opts.search && opts.sort !== "name") {
    const records = Order.find(filter).select("-razorpayOrderId -razorpayPaymentId").sort(defaultSort).skip(opts.skip).limit(opts.limit).maxTimeMS(6500).lean();
    if (showAccounts) records.populate("branch", "branchName").populate("user", "name email");
    const [rows, total] = await Promise.all([records, Order.countDocuments(filter).maxTimeMS(6500)]);
    return pageResult(rows, total, opts);
  }

  const search = new RegExp(opts.search, "i");
  const conditions = [
    { shippingAddress: search },
    { $expr: { $regexMatch: { input: { $toString: "$_id" }, regex: search } } },
  ];
  if (showAccounts) conditions.push({ "user.email": search }, { $expr: {
    $regexMatch: { input: { $trim: { input: { $concat: [
      { $ifNull: ["$user.name.firstName", ""] }, " ", { $ifNull: ["$user.name.lastName", ""] },
    ] } } }, regex: search },
  } });
  const sort = opts.sort === "name" && showAccounts ? { "user.name.firstName": 1, "user.name.lastName": 1, _id: 1 } : defaultSort;
  const [result] = await Order.aggregate([
    { $match: filter },
    { $project: orderProjection },
    ...(showAccounts ? [
      { $lookup: { from: "users", localField: "user", foreignField: "_id", pipeline: [{ $project: { name: 1, email: 1 } }], as: "user" } },
      { $set: { user: { $first: "$user" } } },
    ] : []),
    ...(opts.search ? [{ $match: { $or: conditions } }] : []),
    { $facet: {
      records: [
        { $sort: sort }, { $skip: opts.skip }, { $limit: opts.limit },
        ...(showAccounts ? [
          { $lookup: { from: "branches", localField: "branch", foreignField: "_id", pipeline: [{ $project: { branchName: 1 } }], as: "branch" } },
          { $set: { branch: { $first: "$branch" } } },
        ] : []),
      ],
      total: [{ $count: "count" }],
    } },
  ]).option({ maxTimeMS: 6500 });
  return pageResult(result.records, result.total[0]?.count ?? 0, opts);
}

async function listAccounts(Model, query, { branchRecord = false } = {}) {
  const opts = options(query);
  const filter = {};
  const fields = branchRecord ? ["branchName", "branchAddress", "contactNumber"] : ["name.firstName", "name.lastName", "email", "contactNumber"];
  if (opts.branch && !branchRecord) filter.branch = opts.branch;
  if (opts.range) filter.createdAt = opts.range;
  if (opts.search) {
    const pattern = new RegExp(opts.search, "i");
    filter.$or = fields.map((name) => ({ [name]: pattern }));
    if (!branchRecord) filter.$or.push({ $expr: { $regexMatch: {
      input: { $concat: [{ $ifNull: ["$name.firstName", ""] }, " ", { $ifNull: ["$name.lastName", ""] }] }, regex: pattern,
    } } });
  }
  const direction = opts.sort === "oldest" ? 1 : -1;
  const sort = opts.sort === "name"
    ? (branchRecord ? { branchName: 1, _id: 1 } : { "name.firstName": 1, "name.lastName": 1, _id: 1 })
    : { createdAt: direction, _id: direction };
  const records = Model.find(filter).select("-socketId -password").sort(sort).skip(opts.skip).limit(opts.limit).maxTimeMS(6500).lean();
  if (!branchRecord) records.populate("branch", "branchName");
  const [rows, total] = await Promise.all([records, Model.countDocuments(filter).maxTimeMS(6500)]);
  return pageResult(rows, total, opts);
}

async function listCaptainQueue(query, captain) {
  if (!captain.branch) throw new HttpError(400, "No delivery branch is assigned");
  const limit = number(query.pageSize, "page size", 12, 50);
  const activePage = number(query.activePage, "assigned page", 1, 1000);
  const availablePage = number(query.availablePage, "available page", 1, 1000);
  const branch = { branch: captain.branch, paymentStatus: "pending" };
  const available = { ...branch, captain: null, deliveryStatus: "pending" };
  const active = { ...branch, $or: [
    { captain: captain._id, deliveryStatus: { $in: ["pending", "reached"] } },
    { captain: null, deliveryStatus: "reached" },
  ] };
  async function lane(filter, page) {
    const [rows, total] = await Promise.all([
      Order.find(filter).select("-razorpayOrderId -razorpayPaymentId")
        .sort({ createdAt: 1, _id: 1 }).skip((page - 1) * limit).limit(limit).maxTimeMS(6500).lean(),
      Order.countDocuments(filter).maxTimeMS(6500),
    ]);
    return pageResult(rows, total, { page, limit });
  }
  const [assigned, queue] = await Promise.all([lane(active, activePage), lane(available, availablePage)]);
  return { assigned, available: queue };
}

async function audit(query) {
  const opts = options(query);
  const eventFilter = opts.range ? { "events.at": opts.range } : {};
  const project = (entity) => ({ $project: {
    _id: "$events._id", entity: { $literal: entity }, entityId: "$_id",
    type: "$events.type", at: "$events.at", actorRole: "$events.actorRole", actorId: "$events.actorId",
    previousStatus: "$events.previousStatus", newStatus: "$events.newStatus",
    reason: "$events.reason", price: "$events.price", previousPrice: "$events.previousPrice",
  } });
  const pipeline = (entity) => [{ $match: { "events.0": { $exists: true } } }, { $unwind: "$events" },
    { $match: eventFilter }, project(entity)];
  const [result] = await Order.aggregate([
    ...pipeline("order"), { $unionWith: { coll: "cylinders", pipeline: pipeline("cylinder") } },
    { $facet: {
      records: [{ $sort: { at: -1, _id: -1 } }, { $skip: opts.skip }, { $limit: opts.limit }],
      total: [{ $count: "count" }],
    } },
  ]).option({ maxTimeMS: 6500 });
  return pageResult(result?.records ?? [], result?.total[0]?.count ?? 0, opts);
}

module.exports = { dateRange, listOrders, listAccounts, listCaptainQueue, audit };
